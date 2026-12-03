// First-person player: Rapier kinematic character (capsule + controller, auto
// step-up), head-driven locomotion + turning (HeadControl), jets/hover, health.
(function () {
  const GAME = window.GAME;
  const V3 = THREE.Vector3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const EYE = 1.62, HALF = 0.55, RAD = 0.35;

  class Player {
    constructor(game, spawn) {
      this.g = game;
      const R = game.phys.R, W = game.phys.world;
      this.pos = spawn.clone();
      this.vel = new V3();
      this.yaw = 0; this.pitch = -0.05;
      this.hp = 100; this.maxHp = 100; this.hurtT = 9; this.hurtFlash = 0;
      this.fuel = 2.5; this.hovering = false; this.onGround = false;
      this.body = W.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + HALF + RAD, spawn.z));
      this.collider = W.createCollider(R.ColliderDesc.capsule(HALF, RAD).setFriction(0.2), this.body);
      game.phys.byCollider.set(this.collider.handle, { kind: 'player', ground: true, player: true });
      this.cc = W.createCharacterController(0.04);
      this.cc.enableAutostep(0.55, 0.25, false);
      this.cc.enableSnapToGround(0.4);
      this.cc.setMaxSlopeClimbAngle(52 * Math.PI / 180);
      this.cc.setMinSlopeSlideAngle(60 * Math.PI / 180);
      this.cc.setApplyImpulsesToDynamicBodies(true);
      // locomotion state
      this.lean = { walk: 0, strafe: 0 };
      this.keys = {};
      this.mouse = { dx: 0, dy: 0 };
      this.dead = false; this.deadT = 0;
    }

    jet() {
      this.vel.y = Math.max(this.vel.y, 11.5);
      const f = new V3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      this.vel.addScaledVector(f, 3);
      this.fuel = 2.5;
      this.g.fx.kick(0.15);
      this._jetFx(40, 1);
    }
    hover(dt) {
      if (this.fuel <= 0 || this.onGround) return;
      this.fuel -= dt;
      this.hovering = true;
      this.vel.y += (1.2 - this.vel.y) * Math.min(1, dt * 4);
      this._jetFx(6, 0.6);
    }
    _jetFx(n, k) {
      const fx = this.g.fx;
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 0.25 : -0.25;
        const x = this.pos.x + Math.cos(this.yaw) * side, z = this.pos.z - Math.sin(this.yaw) * side;
        fx.add.spawn(x + (Math.random() - 0.5) * 0.2, this.pos.y + 0.3, z + (Math.random() - 0.5) * 0.2,
          (Math.random() - 0.5) * 2, -10 - Math.random() * 6, (Math.random() - 0.5) * 2, 0.45 * k + Math.random() * 0.3, 0.35, { mode: 1, drag: 3, grow: 1 });
      }
    }

    teleport(p) {
      this.pos.copy(p); this.vel.set(0, 0, 0);
      this.body.setTranslation({ x: p.x, y: p.y + HALF + RAD, z: p.z }, true);
      if (this.g.phys.world.propagateModifiedBodyPositionsToColliders) this.g.phys.world.propagateModifiedBodyPositionsToColliders();
    }

    hurt(dmg, from) {
      if (this.dead) return;
      const g = this.g;
      if (g.shield.active && from) {
        const to = new V3(from.x - this.pos.x, 0, from.z - this.pos.z).normalize();
        const fwd = new V3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        if (to.dot(fwd) > 0.3) { dmg *= 0.25; g.shield.hit(); }
      }
      this.hp -= dmg; this.hurtT = 0; this.hurtFlash = Math.min(1, this.hurtFlash + dmg / 25);
      g.fx.kick(Math.min(0.5, dmg / 40));
      if (from) { const push = new V3(this.pos.x - from.x, 0, this.pos.z - from.z).normalize().multiplyScalar(dmg * 0.25); this.vel.add(push); }
      if (this.hp <= 0) { this.dead = true; this.deadT = 0; g.toast('Knocked out — respawning…'); }
    }

    recenter() { if (this.g.head) this.g.head.recenter(); }

    update(dt, head) {
      const g = this.g;
      if (this.dead) {
        this.deadT += dt;
        if (this.deadT > 2.5) { this.dead = false; this.hp = this.maxHp; this.hurtFlash = 0; }
        return;
      }
      // head: lean = walk/strafe, turn = look (HeadControl); keys + mouse as fallback
      const on = head && head.present;
      this.lean.walk = on ? head.walk : 0; this.lean.strafe = on ? head.strafe : 0;
      this.yaw += (on ? head.yawRate : 0) * dt;
      this.pitch += (on ? head.pitchRate : 0) * dt;
      const k = this.keys;
      this.yaw += ((k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0)) * 2.2 * dt;
      this.pitch += ((k.ArrowUp ? 1 : 0) - (k.ArrowDown ? 1 : 0)) * 1.2 * dt;
      this.yaw -= this.mouse.dx * 0.0035; this.pitch -= this.mouse.dy * 0.0035;
      this.mouse.dx = this.mouse.dy = 0;
      if (!(on && Math.abs(head.pitchRate) > 0.01) && !k.ArrowUp && !k.ArrowDown) this.pitch += (-0.04 - this.pitch) * Math.min(1, dt * 0.4);
      this.pitch = clamp(this.pitch, -1.0, 0.9);

      // move intent
      let fwd = this.lean.walk + ((k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0));
      let side = this.lean.strafe + ((k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0));
      fwd = clamp(fwd, -1, 1.35); side = clamp(side, -1, 1);
      const inWater = this.pos.y < g.terrain.WATER - 0.4;
      const speed = (k.ShiftLeft ? 8.5 : 5.2) * (inWater ? 0.5 : 1);
      const f = new V3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), r = new V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const want = f.multiplyScalar(fwd * speed).addScaledVector(r, side * speed * 0.8);
      const acc = this.onGround ? 10 : 2.5;
      this.vel.x += (want.x - this.vel.x) * Math.min(1, dt * acc);
      this.vel.z += (want.z - this.vel.z) * Math.min(1, dt * acc);
      if (k.Space && this.onGround) this.jet();
      // gravity / water
      this.vel.y -= 22 * dt;
      if (this.pos.y < g.terrain.WATER - 1.25) this.vel.y = Math.max(this.vel.y, 2.4);
      this.hovering = false;

      // character controller
      const desired = { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt };
      this.cc.computeColliderMovement(this.collider, desired);
      const mv = this.cc.computedMovement();
      const t = this.body.translation();
      let nx = t.x + mv.x, ny = t.y + mv.y, nz = t.z + mv.z;
      this.onGround = this.cc.computedGrounded();
      if (this.onGround && this.vel.y < 0) { this.vel.y = -1; this.fuel = 2.5; }
      if (dt > 0 && mv.y > desired.y + 1e-4 && this.vel.y > 0 && mv.y < desired.y * 0.5) this.vel.y = 0;   // bonked a ceiling
      // safety: never fall under the terrain
      const gy = g.terrain.surface(nx, nz);
      if (ny - HALF - RAD < gy - 1.5) { ny = gy + HALF + RAD + 0.2; this.vel.y = 0; }
      // move now (not at the next physics step) so the controller never works from a stale pose
      this.body.setTranslation({ x: nx, y: ny, z: nz }, true);
      if (g.phys.world.propagateModifiedBodyPositionsToColliders) g.phys.world.propagateModifiedBodyPositionsToColliders();
      this.pos.set(nx, ny - HALF - RAD, nz);

      // health regen
      this.hurtT += dt;
      if (this.hurtT > 4 && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + 6 * dt);
      this.hurtFlash = Math.max(0, this.hurtFlash - dt * 1.2);
    }

    applyCamera(cam, shake) {
      cam.position.set(this.pos.x, this.pos.y + EYE, this.pos.z);
      const s = shake * shake;
      cam.rotation.set(this.pitch + (Math.random() - 0.5) * 0.04 * s, this.yaw + (Math.random() - 0.5) * 0.04 * s, (Math.random() - 0.5) * 0.03 * s, 'YXZ');
      if (this.dead) { cam.position.y -= Math.min(1.2, this.deadT * 1.5); cam.rotation.z += Math.min(1.2, this.deadT); }
      cam.updateMatrixWorld();
    }
  }
  GAME.Player = Player;
  GAME.EYE = EYE;
})();
