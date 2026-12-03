// Creatures + foes (original designs):
//   stone golem   — slow, tough, slams; shatters into physics rubble
//   spirit beast  — fast fox-wolf packs that flank and lunge
//   bandit        — keeps distance, throws real-physics rocks (block with Fire Shield)
// Alive enemies move kinematically on the terrain (cheap); knockback makes them
// airborne; dead ones become Rapier bodies that tumble.
(function () {
  const GAME = window.GAME;
  const V3 = THREE.Vector3;
  const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const _v = new V3(), _w = new V3();

  const TYPES = {
    golem: { hp: 24, speed: 1.7, r: 0.95, h: 2.7, reach: 2.8, dmg: 18, atkCd: 2.6, aggro: 34, mass: 6 },
    beast: { hp: 5, speed: 6.6, r: 0.55, h: 1.15, reach: 2.0, dmg: 8, atkCd: 1.4, aggro: 38, mass: 1 },
    bandit: { hp: 6, speed: 3.3, r: 0.42, h: 1.8, reach: 18, dmg: 10, atkCd: 2.8, aggro: 36, mass: 1 },
  };

  function toon(color, o = {}) { return new THREE.MeshToonMaterial(Object.assign({ color: C(color), gradientMap: GAME.toonGrad }, o)); }
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  function buildMesh(type, r) {
    const g = new THREE.Group();
    const mats = [];
    const m = (color, o) => { const mm = toon(color, o); mats.push(mm); return mm; };
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.rotation.set(rx, ry, rz);
      me.castShadow = true; g.add(me); return me;
    };
    const parts = {};
    if (type === 'golem') {
      const stone = m(r() < 0.5 ? 0x8d8478 : 0x7b8388, {}), moss = m(0x5f8f45, {});
      const eye = new THREE.MeshBasicMaterial({ color: C(0xffb347).multiplyScalar(3), toneMapped: false });
      parts.body = add(new THREE.DodecahedronGeometry(0.85, 0), stone, 0, 1.55, 0);
      parts.body.scale.set(1.15, 1.0, 0.85);
      add(new THREE.DodecahedronGeometry(0.42, 0), moss, 0.2, 2.25, -0.2);
      parts.head = add(new THREE.DodecahedronGeometry(0.38, 0), stone, 0, 2.45, 0.15);
      add(new THREE.SphereGeometry(0.07, 6, 4), eye, -0.13, 2.5, 0.48);
      add(new THREE.SphereGeometry(0.07, 6, 4), eye, 0.13, 2.5, 0.48);
      parts.armL = add(box(0.45, 1.3, 0.45), stone, -1.05, 1.45, 0); parts.armL.geometry.translate(0, -0.45, 0);
      parts.armR = add(box(0.45, 1.3, 0.45), stone, 1.05, 1.45, 0); parts.armR.geometry.translate(0, -0.45, 0);
      parts.legL = add(box(0.5, 0.8, 0.5), stone, -0.42, 0.4, 0);
      parts.legR = add(box(0.5, 0.8, 0.5), stone, 0.42, 0.4, 0);
    } else if (type === 'beast') {
      const fur = m(r() < 0.5 ? 0xeef3ff : 0xd8e6ff), mark = m(0x3a6fd8), dark = m(0x1d2540);
      const eye = new THREE.MeshBasicMaterial({ color: C(0x8fe3ff).multiplyScalar(3), toneMapped: false });
      parts.body = add(box(0.5, 0.45, 1.15), fur, 0, 0.75, 0);
      add(box(0.52, 0.12, 0.6), mark, 0, 1.0, -0.1);
      parts.head = add(box(0.4, 0.38, 0.45), fur, 0, 1.05, 0.68);
      add(box(0.22, 0.18, 0.3), fur, 0, 0.98, 0.98);
      add(new THREE.ConeGeometry(0.1, 0.28, 4), mark, -0.13, 1.35, 0.6);
      add(new THREE.ConeGeometry(0.1, 0.28, 4), mark, 0.13, 1.35, 0.6);
      add(new THREE.SphereGeometry(0.045, 6, 4), eye, -0.11, 1.1, 0.91);
      add(new THREE.SphereGeometry(0.045, 6, 4), eye, 0.11, 1.1, 0.91);
      parts.tail = add(new THREE.ConeGeometry(0.15, 0.8, 5), mark, 0, 0.95, -0.85, -1.0, 0, 0);
      parts.legs = [[-0.17, 0.4], [0.17, 0.4], [-0.17, -0.4], [0.17, -0.4]].map(([x, z]) => add(box(0.14, 0.55, 0.14), dark, x, 0.28, z));
    } else {
      const cloth = m([0x8a3b2e, 0x3e5f8a, 0x5c4a7a, 0x6a6a3a][(r() * 4) | 0]), skin = m(0xd6a57c), hat = m(0xc9a86a), belt = m(0x2b2320);
      parts.body = add(new THREE.CylinderGeometry(0.3, 0.38, 0.95, 8), cloth, 0, 1.05, 0);
      add(new THREE.CylinderGeometry(0.39, 0.39, 0.1, 8), belt, 0, 0.75, 0);
      parts.head = add(new THREE.SphereGeometry(0.21, 10, 8), skin, 0, 1.7, 0);
      add(new THREE.ConeGeometry(0.42, 0.22, 10), hat, 0, 1.92, 0);
      parts.armL = add(box(0.15, 0.7, 0.15), cloth, -0.42, 1.3, 0); parts.armL.geometry.translate(0, -0.25, 0);
      parts.armR = add(box(0.15, 0.7, 0.15), cloth, 0.42, 1.3, 0); parts.armR.geometry.translate(0, -0.25, 0);
      parts.legL = add(box(0.18, 0.6, 0.18), belt, -0.15, 0.3, 0);
      parts.legR = add(box(0.18, 0.6, 0.18), belt, 0.15, 0.3, 0);
    }
    // health bar
    const bar = new THREE.Group();
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1), new THREE.MeshBasicMaterial({ color: 0x1a1010, transparent: true, opacity: 0.6, depthWrite: false }));
    const fg = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1), new THREE.MeshBasicMaterial({ color: C(0xff5a3a).multiplyScalar(1.6), toneMapped: false }));
    fg.position.z = 0.001; fg.geometry.translate(0.5, 0, 0); fg.position.x = -0.5;
    bar.add(bg, fg); bar.visible = false;
    g.add(bar);
    return { g, mats, parts, bar, fg };
  }

  class Enemy {
    constructor(type, pos, r) {
      const T = TYPES[type];
      this.type = type; this.T = T;
      this.pos = pos.clone(); this.vel = new V3(); this.yaw = r() * 6.28;
      this.hp = T.hp; this.maxHp = T.hp; this.alive = true;
      this.state = 'idle'; this.atkT = 1 + r() * 2; this.flash = 0; this.burnT = 0; this.airborne = false;
      this.wander = r() * 6.28; this.thinkT = 0; this.avoid = 0; this.anim = r() * 10;
      this.aggro = false; this.chunk = null; this.stun = 0;
      const mm = buildMesh(type, r);
      Object.assign(this, mm);
      this._c = new V3();
    }
    center() { return this._c.set(this.pos.x, this.pos.y + this.T.h * 0.55, this.pos.z); }
  }

  class Enemies {
    constructor(game) {
      this.g = game; this.list = [];
      this.rocks = [];
      this.maxAlive = 16;
      this.ambientT = 28;
      this.kills = 0;
      this.rockPool = null;
    }

    // ---------- spawning ----------
    onChunk(ch, r) {
      const g = this.g, T = g.terrain, CH = T.CHUNK;
      const cx = (ch.cx + 0.5) * CH, cz = (ch.cz + 0.5) * CH;
      const dist = Math.hypot(cx - T.spawn.x, cz - T.spawn.z) / CH;
      if (dist < 1.2 && !(ch.cx === 0 && ch.cz === -1)) return;
      const d = clamp(dist / 8, 0, 1);
      const forced = ch.cx === 0 && ch.cz === -1;
      if (!forced && r() > 0.2 + 0.32 * d) return;
      const kind = forced ? 'bandit' : r() < 0.4 ? 'beast' : r() < 0.6 ? 'bandit' : 'golem';
      const n = kind === 'golem' ? 1 + (d > 0.55 && r() < 0.5 ? 1 : 0) : kind === 'beast' ? 3 + ((r() * (1 + d * 2)) | 0) : 2 + ((r() * (1 + d * 2)) | 0);
      let px = ch.cx * CH + 8 + r() * (CH - 16), pz = ch.cz * CH + 8 + r() * (CH - 16);
      if (forced) { px = 18; pz = -34; }
      for (let i = 0; i < n; i++) {
        const x = px + (r() - 0.5) * 8, z = pz + (r() - 0.5) * 8;
        if (T.surface(x, z) < T.WATER + 0.3) continue;
        this.spawn(kind, x, z, ch, r);
      }
      if (forced) this.spawn('golem', px + 6, pz - 6, ch, r);
    }
    onUnload(ch) {
      for (const e of this.list) if (e.chunk === ch) this._despawn(e);
      this.list = this.list.filter(e => !e.gone);
    }
    spawn(type, x, z, ch, r = Math.random) {
      if (this.list.filter(e => e.alive).length >= this.maxAlive) return null;
      const T = this.g.terrain;
      const e = new Enemy(type, new V3(x, T.surface(x, z), z), r);
      e.chunk = ch || null;
      e.g.position.copy(e.pos);
      this.g.scene.add(e.g);
      this.list.push(e);
      return e;
    }
    _despawn(e) { e.gone = true; e.alive = false; if (e.g.parent) e.g.parent.remove(e.g); for (const m of e.mats) m.dispose(); }

    // ---------- queries ----------
    near(p, r) { return this.list.filter(e => e.alive && e.center().distanceTo(p) < r + e.T.r); }
    inCone(origin, dir, maxD, maxAng) {
      const out = [];
      for (const e of this.list) {
        if (!e.alive) continue;
        const to = _v.copy(e.center()).sub(origin);
        const d = to.length();
        if (d > maxD + e.T.r) continue;
        const a = Math.acos(clamp(to.dot(dir) / (d || 1), -1, 1));
        const slack = Math.atan2(e.T.r, d);
        if (a < maxAng + slack) out.push({ e, s: a / maxAng + d / maxD * 0.5 });
      }
      out.sort((a, b) => a.s - b.s);
      return out.map(o => o.e);
    }
    // first enemy whose body capsule a moving sphere touches this step
    sweep(p, dir, step, r, skip) {
      let best = null, bt = Infinity;
      for (const e of this.list) {
        if (!e.alive || (skip && skip.has(e))) continue;
        const c = e.center();
        const rel = _v.copy(c).sub(p);
        const t = clamp(rel.dot(dir), 0, step);
        const closest = _w.copy(p).addScaledVector(dir, t);
        const dy = Math.max(0, Math.abs(closest.y - c.y) - e.T.h * 0.35);
        const dxz = Math.hypot(closest.x - c.x, closest.z - c.z);
        if (Math.hypot(dxz, dy) < e.T.r + r && t < bt) { bt = t; best = e; }
      }
      return best;
    }

    // ---------- damage ----------
    damage(e, dmg, vel, o = {}) {
      if (!e || !e.alive) return;
      e.hp -= dmg;
      e.flash = 1;
      e.aggro = true;
      if (o.burn) e.burnT = Math.max(e.burnT, o.burn);
      if (vel) {
        const k = 1 / e.T.mass;
        e.vel.addScaledVector(vel, k);
        if (vel.y * k > 2) { e.airborne = true; }
        e.stun = Math.max(e.stun, 0.35 * k);
      }
      if (e.hp <= 0) this.kill(e, vel);
    }
    blast(c, r, dmg, power, o) {
      for (const e of this.list) {
        if (!e.alive) continue;
        const d = e.center().distanceTo(c);
        if (d > r + e.T.r) continue;
        const k = clamp(1 - d / (r + e.T.r), 0.2, 1);
        const dir = _v.copy(e.center()).sub(c); dir.y = Math.max(0.2, dir.y); dir.normalize();
        this.damage(e, dmg * k, dir.multiplyScalar(power * k).add(new V3(0, (o && o.up || 3) * k, 0)), { burn: o && o.heat ? 2.5 : 0 });
      }
    }
    kill(e, vel) {
      const g = this.g;
      e.alive = false; this.kills++;
      e.bar.visible = false;
      g.onKill && g.onKill(e);
      const c = e.center().clone();
      if (e.type === 'golem') {
        // shatter into real rubble
        g.scene.remove(e.g);
        const stone = e.mats[0].color.clone();
        for (let i = 0; i < 9; i++) {
          const s = 0.3 + Math.random() * 0.45;
          const ent = new GAME.Entity('shard');
          g.phys.createEntity(ent, { pos: new V3(e.pos.x + (Math.random() - 0.5) * 1.4, e.pos.y + 0.4 + Math.random() * 2.2, e.pos.z + (Math.random() - 0.5) * 1.4),
            dynamic: true, shapes: [{ t: 'box', hx: s, hy: s * 0.8, hz: s }], density: 1800 });
          g.phys.addPart(ent, g.world.pools.box, new THREE.Matrix4().makeScale(s * 2, s * 1.6, s * 2), stone);
          ent.tough = 3; ent.mat = 'stone'; ent.size = s * 2;
          const out = new V3(Math.random() - 0.5, Math.random() * 0.8 + 0.3, Math.random() - 0.5).normalize().multiplyScalar(5 + Math.random() * 5);
          if (vel) out.addScaledVector(vel, 0.3);
          g.phys.impulse(ent, out);
          g.extraEnts.push(ent);
        }
        g.fx.dust(c, 14, 1.6);
        g.fx.kick(0.3);
        g.popup('GOLEM SHATTERED', '#ffcf8a');
        e.gone = true;
      } else {
        // ragdoll-lite: the whole figure becomes one tumbling body
        const ent = new GAME.Entity('corpse');
        const hh = e.T.h * 0.4;
        g.phys.createEntity(ent, { pos: new V3(e.pos.x, e.pos.y + hh + 0.1, e.pos.z), quat: new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), e.yaw),
          dynamic: true, shapes: [{ t: 'box', hx: e.T.r * 0.8, hy: hh, hz: e.T.r * (e.type === 'beast' ? 1.6 : 0.8) }], density: 300, angDamp: 0.6 });
        ent.obj = e.g; ent.objOff = new V3(0, -hh - 0.1, 0); ent.keepDynamic = true;
        g.phys.impulse(ent, (vel ? vel.clone() : new V3(0, 3, 0)).add(new V3(0, 2, 0)));
        ent.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * 40, y: (Math.random() - 0.5) * 20, z: (Math.random() - 0.5) * 40 }, true);
        e.corpse = ent; e.deadT = 0;
        if (e.type === 'beast') g.fx.puff(c, 8, 0.8, [0.75, 0.85, 1], 1, 2, 1.5);
      }
    }

    // ---------- per frame ----------
    update(dt) {
      const g = this.g, T = g.terrain, P = g.player;
      const pp = P.pos;
      this.ambientT -= dt;
      if (this.ambientT <= 0) {
        this.ambientT = 40 + Math.random() * 25;
        if (this.list.filter(e => e.alive).length < 5) {
          // a beast pack lopes in from somewhere around the player
          const a = Math.random() * 6.28, d = 45;
          const x = pp.x + Math.cos(a) * d, z = pp.z + Math.sin(a) * d;
          if (T.surface(x, z) > T.WATER + 0.3) {
            for (let i = 0; i < 3; i++) { const e = this.spawn('beast', x + (Math.random() - 0.5) * 5, z + (Math.random() - 0.5) * 5, g.world.chunkAt(x, z)); if (e) e.aggro = true; }
            g.toast('Something is hunting you…');
          }
        }
      }
      for (const e of this.list) {
        if (!e.alive) {
          if (e.corpse) {
            e.deadT += dt;
            if (e.deadT > 3.5) {
              const s = Math.max(0, 1 - (e.deadT - 3.5) / 1.2);
              e.g.scale.setScalar(s);
              if (s <= 0) { g.phys.remove(e.corpse); e.corpse = null; this._despawn(e); }
            }
          }
          continue;
        }
        this._think(e, dt, pp);
      }
      this.list = this.list.filter(e => !e.gone);
      this._updateRocks(dt);
    }

    _think(e, dt, pp) {
      const g = this.g, T = g.terrain, Ty = e.T;
      const toP = _v.set(pp.x - e.pos.x, 0, pp.z - e.pos.z);
      const dist = toP.length();
      if (dist > 90) return;    // dormant far away
      if (!e.aggro && dist < Ty.aggro) e.aggro = true;
      e.anim += dt;
      e.flash = Math.max(0, e.flash - dt * 4);
      e.stun = Math.max(0, e.stun - dt);
      e.atkT -= dt;
      // burning
      if (e.burnT > 0) {
        e.burnT -= dt;
        e.hp -= dt * 1.5;
        if (Math.random() < dt * 25) { const c = e.center(); g.fx.flame(_w.set(c.x, c.y, c.z), new V3(0, 2.5, 0), 0.45, 0.5, Ty.r * 2); }
        if (e.hp <= 0) { this.kill(e, null); return; }
        if (e.pos.y < T.WATER - 0.4) e.burnT = 0;
      }
      // desired movement
      let want = new V3();
      if (e.aggro && e.stun <= 0) {
        toP.normalize();
        if (e.type === 'bandit') {
          const keep = dist < 11 ? -1 : dist > 19 ? 1 : 0;
          const strafe = new V3(-toP.z, 0, toP.x).multiplyScalar(Math.sin(e.anim * 0.7 + e.wander) * 0.6);
          want.copy(toP).multiplyScalar(keep).add(strafe);
          if (e.atkT <= 0 && dist < 30) { this._throw(e); e.atkT = Ty.atkCd * (0.8 + Math.random() * 0.4); }
        } else if (e.type === 'beast') {
          // flank: circle in at an angle, then lunge
          const flank = new V3(-toP.z, 0, toP.x).multiplyScalar(dist > 6 ? Math.sin(e.wander) * 0.8 : 0);
          want.copy(toP).add(flank);
          if (dist < Ty.reach + 0.6 && e.atkT <= 0) {
            e.atkT = Ty.atkCd; e.vel.addScaledVector(toP, 7); e.vel.y += 3; e.airborne = true; e.lunge = 0.4;
          }
        } else {
          want.copy(toP);
          if (dist < Ty.reach && e.atkT <= 0) { e.atkT = Ty.atkCd; e.slam = 0.6; }
        }
      } else if (!e.aggro) {
        e.thinkT -= dt;
        if (e.thinkT <= 0) { e.thinkT = 2 + Math.random() * 3; e.wander += (Math.random() - 0.5) * 2; e.idleMove = Math.random() < 0.5; }
        if (e.idleMove) want.set(Math.cos(e.wander), 0, Math.sin(e.wander)).multiplyScalar(0.35);
      }
      // obstacle check (houses, rocks): steer around
      e.avoidT = (e.avoidT || 0) - dt;
      if (want.lengthSq() > 0.01 && e.avoidT <= 0) {
        e.avoidT = 0.3;
        const d = want.clone().normalize();
        const hit = g.phys.ray(_w.set(e.pos.x, e.pos.y + 0.6, e.pos.z), d, 2.2 + Ty.r);
        e.avoid = hit && hit.entity && !hit.entity.ground ? (e.avoid || (Math.random() < 0.5 ? 1 : -1)) : 0;
      }
      if (e.avoid) want.applyAxisAngle(new V3(0, 1, 0), e.avoid * 1.2);
      // slam / lunge damage
      if (e.slam > 0) {
        const before = e.slam;
        e.slam -= dt;
        if (before > 0.25 && e.slam <= 0.25) {
          g.fx.dust(e.pos.clone().add(toP.clone().multiplyScalar(1.6)), 8, 1.2);
          g.fx.kick(0.25);
          if (dist < Ty.reach + 0.5) g.player.hurt(Ty.dmg, e.pos);
          g.combat.blast(e.pos.clone().add(toP.clone().multiplyScalar(1.6)), { r: 2.2, power: 7, dmg: 0, noEnemies: true });
        }
      }
      if (e.lunge > 0) {
        e.lunge -= dt;
        if (dist < Ty.r + 0.9 && !e.bit) { e.bit = true; g.player.hurt(Ty.dmg, e.pos); }
        if (e.lunge <= 0) e.bit = false;
      }
      // integrate
      const speed = Ty.speed * (e.pos.y < T.WATER - 0.3 ? 0.45 : 1) * (e.slam > 0 ? 0.1 : 1);
      const ground = T.surface(e.pos.x, e.pos.z);
      if (e.airborne) {
        e.vel.y -= 16 * dt;
        e.pos.addScaledVector(e.vel, dt);
        const gy = T.surface(e.pos.x, e.pos.z);
        if (e.pos.y <= gy) { e.pos.y = gy; e.airborne = false; if (e.vel.y < -9) { this.damage(e, 1.5, null); g.fx.dust(e.pos, 3, 0.8); } e.vel.y = 0; }
      } else {
        const k = Math.min(1, dt * (e.stun > 0 ? 1.5 : 6));
        e.vel.x += (want.x * speed - e.vel.x) * k;
        e.vel.z += (want.z * speed - e.vel.z) * k;
        e.vel.y = 0;
        e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
        e.pos.y = T.surface(e.pos.x, e.pos.z);
      }
      // face movement / player
      const face = e.aggro && dist < 25 ? Math.atan2(pp.x - e.pos.x, pp.z - e.pos.z) : (e.vel.lengthSq() > 0.1 ? Math.atan2(e.vel.x, e.vel.z) : e.yaw);
      let dy = face - e.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      e.yaw += dy * Math.min(1, dt * 6);
      // animate
      const sp = Math.hypot(e.vel.x, e.vel.z);
      const ph = e.anim * (e.type === 'beast' ? 14 : 7) * Math.min(1, sp / 2);
      const P = e.parts;
      if (e.type === 'beast') {
        P.legs.forEach((l, i) => { l.rotation.x = Math.sin(ph + (i % 2 ? Math.PI : 0) + (i > 1 ? 1 : 0)) * 0.7 * Math.min(1, sp / 3); });
        P.tail.rotation.y = Math.sin(e.anim * 6) * 0.4;
        P.body.position.y = 0.75 + Math.abs(Math.sin(ph)) * 0.06;
      } else {
        const sw = Math.sin(ph) * 0.6 * Math.min(1, sp / 1.5);
        if (P.legL) { P.legL.rotation.x = sw; P.legR.rotation.x = -sw; }
        if (P.armL) {
          P.armL.rotation.x = -sw * 0.7; P.armR.rotation.x = sw * 0.7;
          if (e.slam > 0) { const k = e.slam > 0.25 ? (0.6 - e.slam) / 0.35 : e.slam / 0.25; P.armL.rotation.x = P.armR.rotation.x = -2.6 * k; }
          if (e.throwAnim > 0) { e.throwAnim -= dt; P.armR.rotation.x = -2.4 * Math.sin(Math.PI * (1 - e.throwAnim / 0.5)); }
        }
      }
      e.g.position.copy(e.pos);
      e.g.rotation.set(0, e.yaw, 0);
      if (e.stun > 0) e.g.rotation.x = -0.25 * Math.min(1, e.stun * 3);
      for (const m of e.mats) { m.emissive.setRGB(e.flash * 1.2 + (e.burnT > 0 ? 0.35 : 0), e.flash * 0.5 + (e.burnT > 0 ? 0.1 : 0), e.flash * 0.2); }
      // health bar (after first hit)
      if (e.hp < e.maxHp) {
        e.bar.visible = true;
        e.bar.position.set(0, Ty.h + 0.35, 0);
        e.bar.quaternion.copy(e.g.quaternion).invert().multiply(g.camera.quaternion);
        e.fg.scale.x = Math.max(0.001, e.hp / e.maxHp);
      }
    }

    // ---------- bandit rocks: real physics balls ----------
    _throw(e) {
      const g = this.g, P = g.phys;
      const from = new V3(e.pos.x, e.pos.y + 1.9, e.pos.z);
      const target = g.player.pos.clone(); target.y += 1.2;
      target.addScaledVector(g.player.vel, 0.5);
      const flight = clamp(from.distanceTo(target) / 17, 0.6, 1.6);
      const grav = -13;
      const vel = target.sub(from).multiplyScalar(1 / flight); vel.y -= 0.5 * grav * flight;
      vel.x += (Math.random() - 0.5) * 1.2; vel.z += (Math.random() - 0.5) * 1.2;
      const ent = new GAME.Entity('rockshot');
      const s = 0.28;
      P.createEntity(ent, { pos: from, dynamic: true, ccd: true, shapes: [{ t: 'ball', r: s }], density: 1500 });
      P.addPart(ent, g.world.pools.rock, new THREE.Matrix4().makeScale(s, s, s), C(0x7d7368));
      ent.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
      ent.tough = 1; ent.size = s * 2; ent.mat = 'stone';
      e.throwAnim = 0.5;
      this.rocks.push({ ent, t: 0, live: true });
      g.extraEnts.push(ent);
    }
    _updateRocks(dt) {
      const g = this.g;
      for (const r of this.rocks) {
        if (!r.live || !r.ent.body) { r.live = false; continue; }
        r.t += dt;
        const t = r.ent.body.translation(), v = r.ent.body.linvel();
        const p = _v.set(t.x, t.y, t.z);
        const speed = Math.hypot(v.x, v.y, v.z);
        if (speed < 4 || r.t > 4) { r.live = false; continue; }
        // fire walls burn them up
        for (const z of g.combat.zones) if (z.blocks && z.blocks(p)) { g.fx.fireball(p, 0.3, 12); g.phys.remove(r.ent); r.live = false; break; }
        if (!r.live) continue;
        // the shield deflects
        if (g.shield.active && g.shield.blocks(p)) {
          const out = g.camera.getWorldDirection(new V3()).multiplyScalar(-1);
          r.ent.body.setLinvel({ x: -v.x * 0.5 + out.x * -10, y: 4, z: -v.z * 0.5 + out.z * -10 }, true);
          g.fx.sparks(p, 14, 6); g.fx.fireball(p, 0.3, 10);
          g.shield.hit();
          r.live = false; continue;
        }
        const cam = g.camera.position;
        if (p.distanceTo(cam) < 0.8 || Math.hypot(p.x - g.player.pos.x, p.z - g.player.pos.z) < 0.55 && p.y > g.player.pos.y && p.y < cam.y + 0.3) {
          g.player.hurt(TYPES.bandit.dmg, p);
          r.live = false;
        }
      }
      this.rocks = this.rocks.filter(r => r.live);
    }
  }
  GAME.Enemies = Enemies;
})();
