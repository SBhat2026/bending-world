// Rapier physics + instanced rendering of everything breakable.
//
// Every breakable thing (wall block, roof slab, beam, tree, boulder, golem
// shard) is an Entity: one Rapier body + one or more colliders, drawn as
// instances in a few shared InstancedMeshes (one draw call per shape).
// Entities start FIXED (free for the solver) and get RELEASED to dynamic when
// hit; structural "supports" links cascade a collapse. Settled debris is
// frozen back to fixed after a while, so the awake set stays within budget.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1);

  // ---------- instanced pools ----------
  class InstPool {
    constructor(scene, geo, mat, cap, opts = {}) {
      this.cap = cap;
      this.mesh = new THREE.InstancedMesh(geo, mat, cap);
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.mesh.castShadow = opts.shadow !== false;
      this.mesh.receiveShadow = true;
      this.mesh.frustumCulled = false;
      this.mesh.count = 0;
      this.free = [];
      this.top = 0;
      this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
      // allocate instanceColor up front so the shader compiles with it
      this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      this.dirty = false;
      scene.add(this.mesh);
    }
    alloc(color) {
      let i = this.free.length ? this.free.pop() : (this.top < this.cap ? this.top++ : -1);
      if (i < 0) return -1;
      if (i >= this.mesh.count) this.mesh.count = i + 1;
      this.mesh.setColorAt(i, color);
      this.mesh.instanceColor.needsUpdate = true;
      return i;
    }
    set(i, m) { this.mesh.setMatrixAt(i, m); this.dirty = true; }
    color(i, c) { this.mesh.setColorAt(i, c); this.mesh.instanceColor.needsUpdate = true; }
    getColor(i, c) { return this.mesh.getColorAt(i, c); }
    release(i) {
      if (i < 0) return;
      this.mesh.setMatrixAt(i, this.zero); this.dirty = true;
      this.free.push(i);
    }
    flush() { if (this.dirty) { this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; } }
    get used() { return this.top - this.free.length; }
  }
  GAME.InstPool = InstPool;

  // ---------- entity ----------
  let nextId = 1;
  class Entity {
    constructor(kind) {
      this.id = nextId++; this.kind = kind;
      this.body = null; this.colliders = [];
      this.parts = [];                  // {pool, idx, local: Matrix4, base: Color}
      this.hp = 1; this.tough = 4;      // impulse (m/s) needed to knock it loose
      this.flammable = 0; this.heat = 0; this.burning = 0; this.burnT = 0; this.charred = false;
      this.supports = []; this.supportedBy = []; this.released = false;
      this.dynamic = false; this.sleepT = 0; this.bornT = 0;
      this.chunk = null; this.key = null;   // chunk + stable id for persistence
      this.mass = 1; this.size = 1;
    }
  }
  GAME.Entity = Entity;

  class Physics {
    constructor(R, scene) {
      this.R = R;
      this.world = new R.World({ x: 0, y: -13, z: 0 });
      this.world.timestep = 1 / 60;
      this.step60 = true;
      this.scene = scene;
      this.byCollider = new Map();
      this.dynamics = new Set();
      this.pending = [];                // delayed structural releases
      this.acc = 0; this.time = 0;
      this.stepMs = 0;
      this.maxAwake = 150; this.maxDynamic = 420;
      this.onRelease = null;            // (entity) → persistence hook
      this.ballCache = new Map();
    }

    // ----- creation -----
    // desc: { pos:Vector3, quat?:Quaternion, shapes:[{t:'box',hx,hy,hz}|{t:'ball',r}|{t:'cyl',hh,r}, off?:[x,y,z], q?:Quaternion, density?}],
    //         dynamic?, friction?, linDamp?, angDamp?, ccd? }
    createEntity(ent, desc) {
      const R = this.R;
      const bd = (desc.dynamic ? R.RigidBodyDesc.dynamic() : R.RigidBodyDesc.fixed())
        .setTranslation(desc.pos.x, desc.pos.y, desc.pos.z)
        .setLinearDamping(desc.linDamp ?? 0.05).setAngularDamping(desc.angDamp ?? 0.3)
        .setCanSleep(true);
      if (desc.quat) bd.setRotation({ x: desc.quat.x, y: desc.quat.y, z: desc.quat.z, w: desc.quat.w });
      if (desc.ccd) bd.setCcdEnabled(true);
      const body = this.world.createRigidBody(bd);
      for (const s of desc.shapes) {
        let cd;
        if (s.t === 'box') cd = R.ColliderDesc.cuboid(s.hx, s.hy, s.hz);
        else if (s.t === 'ball') cd = R.ColliderDesc.ball(s.r);
        else if (s.t === 'cyl') cd = R.ColliderDesc.cylinder(s.hh, s.r);
        else if (s.t === 'cone') cd = R.ColliderDesc.cone(s.hh, s.r);
        else if (s.t === 'capsule') cd = R.ColliderDesc.capsule(s.hh, s.r);
        if (s.off) cd.setTranslation(s.off[0], s.off[1], s.off[2]);
        if (s.q) cd.setRotation({ x: s.q.x, y: s.q.y, z: s.q.z, w: s.q.w });
        cd.setDensity(s.density ?? desc.density ?? 600).setFriction(desc.friction ?? 0.8).setRestitution(0.05);
        const c = this.world.createCollider(cd, body);
        ent.colliders.push(c);
        this.byCollider.set(c.handle, ent);
      }
      ent.body = body;
      ent.dynamic = !!desc.dynamic;
      ent.bornT = this.time;
      if (ent.dynamic) { ent.released = true; this.dynamics.add(ent); }
      ent.mass = Math.max(0.05, body.mass());
      this.syncParts(ent);
      return ent;
    }

    addPart(ent, pool, local, color) {
      const idx = pool.alloc(color);
      if (idx < 0) return null;
      const part = { pool, idx, local: local.clone(), base: color.clone() };
      ent.parts.push(part);
      return part;
    }

    syncParts(ent) {
      if (!ent.body) return;
      const t = ent.body.translation(), r = ent.body.rotation();
      P.set(t.x, t.y, t.z); Q.set(r.x, r.y, r.z, r.w);
      M4.compose(P, Q, S1);
      for (const p of ent.parts) p.pool.set(p.idx, this._tmp.multiplyMatrices(M4, p.local));
      if (ent.obj) { ent.obj.position.copy(P); ent.obj.quaternion.copy(Q); if (ent.objOff) ent.obj.position.add(ent.objOff.clone().applyQuaternion(Q)); }
    }

    // ----- state changes -----
    release(ent, vel, point) {
      if (!ent.body || ent.dead) return;
      if (!ent.dynamic) {
        ent.body.setBodyType(this.R.RigidBodyType.Dynamic, true);
        ent.body.setLinearDamping(0.2); ent.body.setAngularDamping(0.9);
        ent.dynamic = true;
        ent.mass = Math.max(0.05, ent.body.mass());
        this.dynamics.add(ent);
      }
      ent.sleepT = 0; ent.slowT = 0;
      ent.body.wakeUp();
      if (!ent.released) {
        ent.released = true; ent.releaseT = this.time;
        if (this.onRelease) this.onRelease(ent);
        // whatever rested on it loses a support
        for (const s of ent.supports) {
          if (s.released || s.dead) continue;
          const left = s.supportedBy.filter(b => !b.released && !b.dead).length;
          const need = s.needSupport ?? 1;
          if (left < need || (s.supportFrac && left / s.supportedBy.length < s.supportFrac))
            this.pending.push({ ent: s, t: this.time + 0.05 + Math.random() * 0.12 });
        }
      }
      if (vel) this.impulse(ent, vel, point);
    }
    // vel: desired velocity change (m/s), applied as an impulse
    impulse(ent, vel, point) {
      if (!ent.body || !ent.dynamic || ent.dead) return;
      const m = ent.mass;
      if (point) ent.body.applyImpulseAtPoint({ x: vel.x * m, y: vel.y * m, z: vel.z * m }, { x: point.x, y: point.y, z: point.z }, true);
      else ent.body.applyImpulse({ x: vel.x * m, y: vel.y * m, z: vel.z * m }, true);
    }
    freeze(ent) {
      if (!ent.body || !ent.dynamic || ent.dead) return;
      ent.body.setBodyType(this.R.RigidBodyType.Fixed, false);
      ent.dynamic = false;
      this.dynamics.delete(ent);
      this.syncParts(ent);
    }
    remove(ent) {
      if (ent.dead) return;
      ent.dead = true;
      for (const c of ent.colliders) this.byCollider.delete(c.handle);
      if (ent.body) this.world.removeRigidBody(ent.body);
      ent.body = null; ent.colliders.length = 0;
      for (const p of ent.parts) p.pool.release(p.idx);
      ent.parts.length = 0;
      if (ent.obj && ent.obj.parent) ent.obj.parent.remove(ent.obj);
      this.dynamics.delete(ent);
    }

    // ----- queries -----
    entityOf(collider) { return collider ? this.byCollider.get(collider.handle) : null; }
    // all entities whose colliders overlap a sphere
    sphere(center, r, fn) {
      const R = this.R;
      let ball = this.ballCache.get(r);
      if (!ball) { ball = new R.Ball(r); this.ballCache.set(r, ball); }
      // collect first: touching bodies inside Rapier's query callback is
      // silently dropped (the world is borrowed for the query)
      const seen = new Set();
      this.world.intersectionsWithShape({ x: center.x, y: center.y, z: center.z }, { x: 0, y: 0, z: 0, w: 1 }, ball, (c) => {
        const e = this.byCollider.get(c.handle);
        if (e) seen.add(e);
        return true;
      });
      for (const e of seen) fn(e);
    }
    // first hit along a segment: {point, normal, entity, collider, dist} | null
    ray(origin, dir, maxDist, exclude) {
      const R = this.R;
      const ray = new R.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
      const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, undefined, exclude || undefined);
      if (!hit) return null;
      const toi = hit.toi ?? hit.timeOfImpact;
      return {
        dist: toi, collider: hit.collider, entity: this.byCollider.get(hit.collider.handle) || null,
        point: new THREE.Vector3(origin.x + dir.x * toi, origin.y + dir.y * toi, origin.z + dir.z * toi),
        normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      };
    }
    // every collider along a segment (for piercing shots), nearest first
    rayAll(origin, dir, maxDist, exclude) {
      const R = this.R;
      const ray = new R.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
      const out = [];
      this.world.intersectionsWithRay(ray, maxDist, true, (h) => {
        const toi = h.toi ?? h.timeOfImpact;
        if (!exclude || h.collider.handle !== exclude.handle)
          out.push({ dist: toi, collider: h.collider, entity: this.byCollider.get(h.collider.handle) || null });
        return true;
      });
      out.sort((a, b) => a.dist - b.dist);
      return out;
    }

    // ----- stepping -----
    step(dt) {
      const t0 = performance.now();
      this.acc += Math.min(dt, 0.1);
      const h = this.world.timestep;
      let n = 0;
      while (this.acc >= h && n < 3) { this.world.step(); this.acc -= h; this.time += h; n++; }
      if (n === 3) this.acc = 0;
      // delayed structural collapses
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const p = this.pending[i];
        if (this.time >= p.t) { this.pending.splice(i, 1); if (!p.ent.released && !p.ent.dead) this.release(p.ent); }
      }
      // pull transforms of awake bodies; freeze settled debris; keep budgets
      let awake = 0;
      const sleepers = [];
      for (const e of this.dynamics) {
        if (!e.body) continue;
        if (e.body.isSleeping()) {
          e.sleepT += dt;
          if (e.sleepT > 3 && !e.keepDynamic) sleepers.push(e);
          continue;
        }
        // crawling along (jittering on the terrain): count it as settled
        const lv = e.body.linvel(), av = e.body.angvel();
        if (lv.x * lv.x + lv.y * lv.y + lv.z * lv.z < 0.09 && av.x * av.x + av.y * av.y + av.z * av.z < 0.25) {
          e.slowT = (e.slowT || 0) + dt;
          if (e.slowT > 1.2 && !e.keepDynamic) { this.syncParts(e); sleepers.push(e); continue; }
        } else e.slowT = 0;
        e.sleepT = 0;
        awake++;
        this.syncParts(e);
        // fell out of the world
        const tr = e.body.translation();
        if (tr.y < -60) { e.fellOut = true; }
      }
      for (const e of sleepers) this.freeze(e);
      // too much moving: freeze the oldest, slowest pieces
      if (awake > this.maxAwake || this.dynamics.size > this.maxDynamic) {
        const list = [...this.dynamics].filter(e => !e.keepDynamic && e.body && !e.body.isSleeping());
        list.sort((a, b) => a.bornT + (a.releaseT || 0) - (b.bornT + (b.releaseT || 0)));
        const over = Math.max(awake - this.maxAwake, this.dynamics.size - this.maxDynamic);
        for (let i = 0; i < over && i < list.length; i++) {
          const v = list[i].body.linvel();
          if (v.x * v.x + v.y * v.y + v.z * v.z < 9 || i < over / 2) this.freeze(list[i]);
        }
      }
      this.awake = awake;
      this.stepMs += (performance.now() - t0 - this.stepMs) * 0.1;
      return n;
    }
  }
  Physics.prototype._tmp = new THREE.Matrix4();
  GAME.Physics = Physics;
})();
