// Water cools fires and moves debris. Ice spells add temporary solid forms.
(function () {
  const GAME = window.GAME;
  const V = THREE.Vector3;
  const BLUE = [0.18, 0.59, 0.98], FOAM = [0.7, 0.94, 1];
  const rand = () => Math.random() - 0.5;
  const spray = (g, p, v, n, size = 0.15, frost = false) => {
    for (let i = 0; i < n; i++) {
      g.fx.add.spawn(p.x + rand() * size, p.y + rand() * size, p.z + rand() * size,
        v.x + rand() * 3, v.y + rand() * 3, v.z + rand() * 3, size * (0.5 + Math.random()),
        0.26 + Math.random() * 0.45, { color: frost || i % 3 === 0 ? FOAM : BLUE, drag: 1.4, grav: -6, grow: 0.15 });
    }
  };

  function current(g, point, radius, force, dir, up = 1) {
    g.combat.smother(point, radius);
    if (force) g.combat.blast(point, { r: radius, power: force, dmg: 0, dir, dirK: 1.7, up });
    spray(g, point, new V().copy(dir || new V()).multiplyScalar(3).setY(up + 1), 18, 0.27);
  }

  function timed(g, duration, callback, cleanup) {
    let elapsed = 0;
    g.fx.effects.push(dt => {
      elapsed += dt;
      callback(Math.min(1, elapsed / duration), dt, elapsed);
      if (elapsed < duration) return true;
      cleanup?.();
      return false;
    });
  }

  function bolt(g, ev, options = {}) {
    const { speed = 25, radius = 2.1, force = 8, dir, origin, gravity = -3, ice = false, pierce = 0 } = options;
    const d = dir || g.aimDir(ev.side);
    let remaining = pierce;
    return g.combat.shoot({
      pos: origin || g.handPos(ev.side), vel: d.clone().multiplyScalar(speed), r: 0.2,
      grav: gravity, life: 1.5, light: false, color: ice ? 0xd0f8ff : 0x4db9ff,
      trail: p => spray(g, p.pos, p.vel.clone().multiplyScalar(-0.09), 3, ice ? 0.1 : 0.19, ice),
      onHit(hit) {
        current(g, hit.point, radius, force, d, ice ? 0.3 : 2);
        return remaining-- > 0;
      },
      onExpire(p) { current(g, p.pos, radius * 0.7, force * 0.5, d); },
    });
  }

  const land = (g, point) => {
    point.y = Math.max(g.terrain.WATER, g.terrain.surface(point.x, point.z));
    return point;
  };
  function iceForm(g, centre, size, yaw, seconds) {
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0),
      new THREE.MeshPhongMaterial({ color: 0x9ae2ff, emissive: 0x133b54, shininess: 85, flatShading: true }));
    mesh.position.copy(centre);
    mesh.rotation.y = yaw;
    mesh.scale.copy(size);
    g.scene.add(mesh);
    const q = new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), yaw);
    const e = new GAME.Entity('ice');
    g.phys.createEntity(e, { pos: centre, quat: q, density: 680,
      shapes: [{ t: 'box', hx: size.x * 0.64, hy: size.y * 0.64, hz: size.z * 0.64 }] });
    e.obj = mesh;
    e.size = Math.max(size.x, size.y, size.z);
    e.tough = 4;
    g.extraEnts.push(e);
    timed(g, seconds, () => {}, () => {
      spray(g, mesh.position, new V(0, 2, 0), 14, 0.18, true);
      if (!e.dead) g.phys.remove(e);
      mesh.geometry.dispose();
      mesh.material.dispose();
    });
  }

  const M = [];
  const add = (g, id, name, effects) => M.push({ g, id, name, cd: 0.55, ...effects });

  add('punch', 'waterjab', 'Water Bolt', { cast: (g, ev) => bolt(g, ev) });
  add('charge', 'breaker', 'Breaker', {
    cast(g, ev) {
      Object.assign(g.moves.mem[ev.side], { charged: false, chargeT: 0 });
      bolt(g, ev, { speed: 29, radius: 5.2, force: 17, gravity: -2 });
    },
  });
  add('twin', 'splitstream', 'Split Stream', {
    cast(g, ev) {
      for (const a of [-0.13, 0.13]) {
        const dir = g.aimDir(ev.side).applyAxisAngle(new V(0, 1, 0), a);
        bolt(g, ev, { speed: 29, dir, radius: 2.6 });
      }
    },
  });
  add('swipe', 'ribbon', 'Water Ribbon', {
    cast(g, ev) {
      const from = g.handPos(ev.side), forward = g.aimDir(ev.side);
      let last = -1;
      timed(g, 0.46, k => {
        const d = forward.clone().applyAxisAngle(new V(0, 1, 0), (k - 0.5) * 1.5 * (ev.dirX || 1));
        const p = from.clone().addScaledVector(d, 3 + k * 6);
        spray(g, p, d.clone().multiplyScalar(5), 5, 0.23);
        if (Math.floor(k * 6) !== last) {
          last = Math.floor(k * 6);
          current(g, p, 1.8, 8, d);
        }
      });
    },
  });
  add('palm', 'bubbleguard', 'Bubble Guard', {
    start(g, ev) { g.shield.on(ev.side, 'water'); ev.wet = 0; },
    tick(g, ev, dt) {
      if ((ev.wet += dt) < 0.13) return;
      ev.wet = 0;
      const p = g.handPos(ev.side).addScaledVector(g.aim.dir, 1.2);
      g.combat.smother(p, 2.5);
      spray(g, p, new V(0, 1.3, 0), 5, 0.2);
    },
    end(g) { g.shield.off(); },
  });
  add('push', 'surge', 'Ground Surge', {
    cast(g, ev) {
      const from = g.player.pos.clone(), dir = g.aimDir(ev.side).setY(0).normalize();
      let last = -1;
      timed(g, 0.85, k => {
        const n = Math.floor(k * 9);
        if (n === last) return;
        last = n;
        current(g, land(g, from.clone().addScaledVector(dir, 2 + 15 * k)), 2.5, 9, dir);
      });
    },
  });
  add('stance', 'waterjet', 'Water Jet', {
    start(g, ev) { ev.wet = 0; },
    tick(g, ev, dt) {
      if ((ev.wet += dt) < 0.13) return;
      ev.wet = 0;
      bolt(g, ev, { speed: 36, radius: 1.7, force: 6, gravity: 0 });
    },
  });
  add('spread', 'icewall', 'Ice Wall', {
    cd: 2,
    cast(g) {
      const p = land(g, g.aimPoint(null, 10).point);
      const yaw = g.player.yaw, right = new V(Math.cos(yaw), 0, -Math.sin(yaw));
      for (let i = -2; i <= 2; i++) {
        const q = land(g, p.clone().addScaledVector(right, i * 0.95));
        q.y += 0.9;
        iceForm(g, q, new V(0.65, 1.35 - Math.abs(i) * 0.16, 0.48), yaw, 7);
      }
      current(g, p, 3, 0);
    },
  });
  add('uppercut', 'geyser', 'Geyser', {
    cast(g, ev) {
      const p = land(g, g.aimPoint(ev.side, 19).point);
      current(g, p.clone().add(new V(0, 0.5, 0)), 3, 10, new V(0, 1, 0), 11);
      timed(g, 0.85, k => spray(g, p, new V(0, 15 * (1 - k), 0), 6, 0.22));
    },
  });
  add('slam', 'tidalring', 'Tidal Ring', {
    cd: 1.8,
    cast(g) {
      const origin = g.player.pos.clone();
      let band = -1;
      timed(g, 0.9, k => {
        const next = Math.floor(k * 5);
        if (next === band) return;
        band = next;
        for (let i = 0; i < 12; i++) {
          const dir = new V(Math.cos(i * Math.PI / 6), 0, Math.sin(i * Math.PI / 6));
          current(g, land(g, origin.clone().addScaledVector(dir, 2 + k * 14)), 1.7, 8, dir);
        }
      });
    },
  });
  add('raise', 'raincloud', 'Cloudburst', {
    cd: 1.8,
    start(g, ev) { ev.orb = g.fx.core(0x67bcff, 0.38); },
    tick(g, ev) { ev.orb?.position.copy(g.handPos(ev.side).add(new V(0, 0.36, -0.18))); },
    end(g, ev) {
      if (ev.orb) g.fx.freeCore(ev.orb);
      if (!ev.thrown) return;
      const p = land(g, g.aimPoint(ev.side, 32).point);
      let clock = 0;
      timed(g, 3.5, (k, dt) => {
        const top = p.clone().add(new V(rand() * 9, 5 + rand(), rand() * 9));
        spray(g, top, new V(0, -14, 0), 5, 0.11);
        if ((clock += dt) > 0.24) { clock = 0; g.combat.smother(p, 6); }
      });
    },
  });
  add('circle', 'whirlpool', 'Whirlpool', {
    cd: 2,
    cast(g, ev) {
      const p = land(g, g.aimPoint(ev.side, 25).point);
      const spin = ev.spin || 1;
      if (g.engine.hands[ev.side]) g.engine.hands[ev.side].trail.length = 0;
      timed(g, 3.1, (k, dt, time) => {
        for (let i = 0; i < 5; i++) {
          const a = spin * (time * 5 + i * Math.PI * 0.4);
          const d = new V(Math.cos(a), 0, Math.sin(a));
          spray(g, p.clone().addScaledVector(d, 3.5 - k * 2), new V(-d.z * 6 * spin, 3, d.x * 6 * spin), 2);
        }
        g.phys.sphere(p, 5, e => {
          if (!e.dynamic || !e.body) return;
          const d = p.clone().sub(e.body.translation());
          d.y = 0;
          d.normalize();
          g.phys.impulse(e, new V(d.x - d.z * spin, 0.25, d.z + d.x * spin).multiplyScalar(dt * 7));
        });
      });
    },
  });
  add('twist', 'corkscrew', 'Corkscrew', {
    cast(g, ev) {
      const dir = g.aimDir(ev.side), right = new V(-dir.z, 0, dir.x).normalize(), up = right.clone().cross(dir);
      const from = g.handPos(ev.side);
      const p = bolt(g, ev, { speed: 22, force: 10, radius: 3, gravity: 0 });
      p.trail = proj => {
        const a = proj.t * 31;
        for (const phase of [a, a + Math.PI]) {
          const tip = proj.pos.clone().addScaledVector(right, Math.cos(phase) * 0.55).addScaledVector(up, Math.sin(phase) * 0.55);
          spray(g, tip, from.clone().sub(tip).normalize().multiplyScalar(4), 2, 0.15);
        }
      };
    },
  });
  add('pinch0', 'iceneedles', 'Ice Needles', {
    cast(g, ev) {
      for (const a of [-0.08, 0, 0.08]) bolt(g, ev, { dir: g.aimDir(ev.side).applyAxisAngle(new V(0, 1, 0), a),
        ice: true, speed: 45, force: 4, radius: 1, gravity: 0 });
    },
  });
  add('pinch1', 'frostpatch', 'Frost Patch', {
    cast(g, ev) {
      const p = land(g, g.aimPoint(ev.side, 15).point);
      current(g, p, 3, 0);
      iceForm(g, p.clone().add(new V(0, 0.11, 0)), new V(2.4, 0.22, 2.4), g.player.yaw, 6);
    },
  });
  add('pinch2', 'skippingstone', 'Skipping Ice', {
    cast(g, ev) {
      const p = bolt(g, ev, { ice: true, speed: 20, radius: 1.8, force: 5, gravity: -13 });
      const hit = p.onHit;
      let bounces = 2;
      p.onHit = (impact, shot) => {
        hit(impact);
        if (!bounces-- || impact.normal?.y < 0.4) return false;
        shot.pos.copy(impact.point).add(new V(0, 0.24, 0));
        shot.vel.y = 4.4;
        return true;
      };
    },
  });
  add('pinch3', 'icecage', 'Ice Cage', {
    cd: 2,
    cast(g, ev) {
      const p = land(g, g.aimPoint(ev.side, 13).point);
      for (let i = 0; i < 5; i++) {
        const angle = i * Math.PI * 0.4;
        const a = land(g, p.clone().add(new V(Math.cos(angle) * 1.34, 0, Math.sin(angle) * 1.34)));
        a.y += 0.67;
        iceForm(g, a, new V(0.34, 1.13, 0.34), angle, 5);
      }
      g.combat.smother(p, 4);
    },
  });
  add('stab', 'icepiercer', 'Ice Lance', {
    cast: (g, ev) => bolt(g, ev, { ice: true, speed: 49, radius: 1.65, force: 10, gravity: 0, pierce: 3 }),
  });
  add('thrust', 'waterspout', 'Waterspout', {
    start(g) {
      g.player.vel.y = Math.max(10.5, g.player.vel.y);
      g.player.fuel = 2.5;
      spray(g, g.player.pos, new V(0, -8, 0), 22, 0.29);
    },
    tick(g, ev, dt) {
      if (g.player.fuel > 0 && !g.player.onGround) {
        g.player.fuel -= dt;
        g.player.vel.y += (0.6 - g.player.vel.y) * Math.min(1, dt * 5);
        spray(g, g.player.pos, new V(0, -10, 0), 7, 0.27);
      }
    },
  });
  add('press', 'wash', 'Cooling Wash', {
    cast(g) {
      const p = g.player.pos.clone();
      const extinguished = g.combat.smother(p, 13);
      timed(g, 0.75, k => {
        const a = k * 38;
        for (let i = 0; i < 6; i++) {
          const b = a + i * Math.PI / 3;
          spray(g, land(g, p.clone().add(new V(Math.cos(b) * k * 12, 0, Math.sin(b) * k * 12))), new V(0, 2, 0), 3, 0.24);
        }
      });
      if (extinguished) g.toast('Nearby fires extinguished');
    },
  });

  GAME.Elements.register({
    id: 'water', name: 'Water', color: '#60cdff', unlocked: true, moves: M,
    ambient(g, moves) {
      const charge = moves.mem.R;
      if (g.rig.isShown('R') && (charge.charged || charge.chargeT > 0.35)) {
        spray(g, g.handPos('R'), new V(0, 0.9, 0), charge.charged ? 3 : 1, 0.09);
      }
    },
  });
})();
