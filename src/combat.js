// Combat core shared by every element: blasts (damage + physics impulses +
// releasing fixed scenery), heat & burning (fire spreads between flammable
// props, water/smother puts it out), and projectiles (raycast-swept so fast
// shots never tunnel).
(function () {
  const GAME = window.GAME = window.GAME || {};
  const V3 = THREE.Vector3;
  const _v = new V3(), _w = new V3();
  const CHAR = new THREE.Color(0x2a2420).convertSRGBToLinear();
  const EMBER = new THREE.Color(0xff7a2a).convertSRGBToLinear();

  class Combat {
    constructor(game) {
      this.g = game;
      this.burning = new Set();
      this.projectiles = [];
      this.zones = [];          // persistent hazards (fire walls, vortices): {update(dt) → alive, pos, r, kill()}
      this.maxBurning = 70;
      this._spreadT = 0;
    }

    // ---------- blasts ----------
    // o: { r, power (m/s at centre), dmg, up (extra upward m/s), heat, from (player-safe), dir (bias), noPlayer }
    blast(c, o) {
      const g = this.g, P = g.phys;
      const r = o.r, power = o.power ?? 8, dmg = o.dmg ?? 1;
      P.sphere(c, r, (e) => {
        if (!e || e.ground || !e.body) return;
        const t = e.body.translation();
        _v.set(t.x - c.x, t.y - c.y + 0.3, t.z - c.z);
        const d = _v.length();
        const k = Math.max(0, 1 - d / (r + e.size * 0.3));
        if (k <= 0) return;
        _v.normalize();
        if (o.dir) _v.addScaledVector(o.dir, o.dirK ?? 0.6).normalize();
        const dv = power * (0.35 + 0.65 * k);
        _w.copy(_v).multiplyScalar(dv); _w.y += (o.up ?? 2) * k;
        if (!e.dynamic) {
          if (dv >= e.tough * (e.charred ? 0.5 : 1)) P.release(e, _w);
          else e.hp -= 0;   // shrugged it off
        } else P.impulse(e, _w);
        if (o.heat && e.flammable) this.heat(e, o.heat * k);
      });
      if (!o.noEnemies && g.enemies) g.enemies.blast(c, r, dmg, power, o);
      if (g.grass && power > 2) g.grass.push(c.x, c.z, r * 1.6 + 1, Math.min(1.4, power / 9));
    }

    // ---------- fire ----------
    heat(e, amount) {
      if (!e || !e.flammable || e.dead || e.charred) return;
      e.heat = Math.min(3, e.heat + amount * e.flammable);
      if (!e.burning && e.heat >= 1 && this.burning.size < this.maxBurning) this.ignite(e);
    }
    ignite(e) {
      if (!e.flammable || e.charred || e.dead) return;
      if (e.body) { const t = e.body.translation(); if (t.y < this.g.terrain.WATER - 0.2) return; }
      e.burning = 1; e.burnT = 0; e.heat = Math.max(e.heat, 1);
      e.burnLife = 7 + Math.random() * 6 + (e.kind === 'tree' ? 6 : 0);
      this.burning.add(e);
    }
    extinguish(e, steam = true) {
      if (!e.burning) return;
      e.burning = 0; e.heat = 0;
      this.burning.delete(e);
      if (steam && e.body) { const t = e.body.translation(); this.g.fx.puff(_v.set(t.x, t.y + 0.5, t.z), 4, 1.2, [0.92, 0.94, 0.96], 1, 2, 1.4); }
    }
    // put out everything within r of c (Smother, water)
    smother(c, r) {
      let n = 0;
      for (const e of [...this.burning]) {
        if (!e.body) { this.burning.delete(e); continue; }
        const t = e.body.translation();
        if (Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) < r) { this.extinguish(e); n++; }
      }
      for (const z of this.zones) if (z.pos && z.pos.distanceTo(c) < r + (z.r || 0) && z.smother) { z.smother(); n++; }
      if (this.g.enemies) for (const en of this.g.enemies.list) if (en.burnT > 0 && en.pos.distanceTo(c) < r) { en.burnT = 0; n++; }
      return n;
    }
    _char(e) {
      e.charred = true;
      for (const p of e.parts) {
        const c = p.base.clone().lerp(CHAR, 0.82);
        p.pool.color(p.idx, c);
      }
    }
    updateBurning(dt) {
      const g = this.g, fx = g.fx, P = g.phys;
      const cam = g.camera.position;
      let spawnBudget = 260;
      for (const e of this.burning) {
        if (e.dead || !e.body) { this.burning.delete(e); continue; }
        e.burnT += dt;
        const t = e.body.translation();
        if (t.y < g.terrain.WATER - 0.3) { this.extinguish(e); continue; }
        // flames, scaled by size; fewer when far
        const far = Math.hypot(t.x - cam.x, t.z - cam.z);
        const rate = (e.kind === 'tree' ? 28 : 12) * (far > 60 ? 0.3 : 1);
        const n = Math.min(spawnBudget, Math.floor(rate * dt + Math.random()));
        spawnBudget -= n;
        const hgt = e.kind === 'tree' ? e.height : e.size;
        for (let i = 0; i < n; i++) {
          const yy = e.kind === 'tree' ? t.y + hgt * (0.35 + Math.random() * 0.55) : t.y + (Math.random() - 0.3) * hgt * 0.5;
          const s = e.kind === 'tree' ? hgt * 0.22 : 0.6;
          fx.add.spawn(t.x + (Math.random() - 0.5) * s * 2, yy, t.z + (Math.random() - 0.5) * s * 2,
            (Math.random() - 0.5) * 0.6, 1.8 + Math.random() * 1.5, (Math.random() - 0.5) * 0.6,
            s * (0.6 + Math.random() * 0.7), 0.5 + Math.random() * 0.5, { mode: 1, drag: 0.6, grav: 2, grow: 0.3 });
        }
        if (Math.random() < dt * 3 && far < 70) fx.puff(_v.set(t.x, t.y + hgt * 0.9, t.z), 1, hgt * 0.25 + 0.6, [0.22, 0.2, 0.2], hgt * 0.3, 2.5, 2.6);
        // glow toward embers while burning
        const k = Math.min(1, e.burnT / e.burnLife);
        if (!e.charred) for (const p of e.parts) p.pool.color(p.idx, p.base.clone().lerp(EMBER, 0.35 + 0.25 * Math.sin(e.burnT * 9 + e.id)).lerp(CHAR, k * 0.7));
        // burnt through: char it and let it go
        if (e.burnT > e.burnLife) {
          this.burning.delete(e); e.burning = 0;
          this._char(e);
          if (!e.dynamic && e.kind !== 'found') {
            P.release(e, _w.set((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2), e.kind === 'tree' ? _v.set(t.x, t.y + hgt, t.z) : null);
          }
        }
      }
      // spread: every 0.5 s each fire heats flammables nearby
      this._spreadT += dt;
      if (this._spreadT > 0.5) {
        this._spreadT = 0;
        for (const e of [...this.burning]) {
          if (!e.body || e.burnT < 1.5) continue;
          const t = e.body.translation();
          P.sphere(_v.set(t.x, t.y + 1, t.z), e.kind === 'tree' ? 3.2 : 2.2, (o) => {
            if (o !== e && o.flammable && !o.burning) this.heat(o, 0.09 + Math.random() * 0.08);
          });
        }
      }
    }

    // ---------- projectiles ----------
    // o: { pos, vel, r, color, life, grav, pierce, onHit(hit, proj) → bool keep, onTick(proj, dt), homing, trail(proj, dt), blockable }
    shoot(o) {
      const p = Object.assign({ life: 3, grav: 0, pierce: 0, r: 0.2, t: 0, alive: true, hitSet: new Set() }, o);
      p.pos = o.pos.clone(); p.vel = o.vel.clone();
      if (o.core !== false) p.core = this.g.fx.core(o.color || 0xff7a1a, o.coreR || p.r);
      if (o.light !== false) p.light = this.g.fx.light(p.pos, o.color || 0xff7a1a, o.lightK || 3, 10, p.life, p.pos);
      this.projectiles.push(p);
      return p;
    }
    _endProj(p) {
      p.alive = false;
      this.g.fx.freeCore(p.core);
      if (p.light) p.light.userData.t = Math.min(p.light.userData.t, 0.12), p.light.userData.follow = null;
    }
    updateProjectiles(dt) {
      const g = this.g, P = g.phys;
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        if (!p.alive) { this.projectiles.splice(i, 1); continue; }
        p.t += dt; p.life -= dt;
        if (p.homing && p.homing.alive) {
          const to = _v.copy(p.homing.center()).sub(p.pos).normalize();
          const sp = p.vel.length();
          p.vel.lerp(to.multiplyScalar(sp), Math.min(1, dt * (p.homingK || 4)));
        }
        if (p.onTick) p.onTick(p, dt);
        p.vel.y += p.grav * dt;
        const step = p.vel.length() * dt;
        const dir = _w.copy(p.vel).normalize();
        let ended = false;
        // enemies first (sphere test along the segment)
        if (g.enemies) {
          const en = g.enemies.sweep(p.pos, dir, step, p.r + 0.15, p.hitSet);
          if (en) {
            p.hitSet.add(en);
            const keep = p.onHit ? p.onHit({ enemy: en, point: en.center().clone(), normal: dir.clone().negate() }, p) : false;
            if (!keep) ended = true;
          }
        }
        if (!ended) {
          const hit = P.ray(p.pos, dir, step + p.r, g.player.collider);
          if (hit && !(hit.entity && p.hitSet.has(hit.entity))) {
            if (hit.entity) p.hitSet.add(hit.entity);
            const keep = p.onHit ? p.onHit(hit, p) : false;
            if (!keep) { p.pos.copy(hit.point); ended = true; }
          }
        }
        if (!ended) p.pos.addScaledVector(p.vel, dt);
        // water
        if (!ended && p.pos.y < g.terrain.WATER && g.terrain.surface(p.pos.x, p.pos.z) < g.terrain.WATER) {
          g.fx.puff(p.pos, 6, 1.1, [0.9, 0.93, 0.96], 1, 2.5, 1.2);
          ended = true;
        }
        if (p.life <= 0 && !ended) { if (p.onExpire) p.onExpire(p); ended = true; }
        if (p.core) {
          p.core.position.copy(p.pos);
          if (p.spinCore) p.core.rotation.y += dt * 20;
        }
        if (p.trail && !ended) p.trail(p, dt);
        if (ended) { this._endProj(p); this.projectiles.splice(i, 1); }
      }
    }

    update(dt) {
      this.updateProjectiles(dt);
      for (let i = this.zones.length - 1; i >= 0; i--) {
        let alive = false;
        try { alive = this.zones[i].update(dt); } catch (e) { console.warn('[zone]', e); }
        if (!alive) { const z = this.zones[i]; if (z.kill) z.kill(); this.zones.splice(i, 1); }
      }
      this.updateBurning(dt);
    }
  }
  GAME.Combat = Combat;
})();
