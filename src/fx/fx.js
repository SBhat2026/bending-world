// Effects: toon particles (additive fire/sparks + alpha smoke/dust/steam),
// a fixed pool of point lights (adding lights recompiles every material),
// scorch decals, glowing cores for projectiles, screen shake.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const V3 = THREE.Vector3;

  // fire colour ramp over normalized age (0 = born): white-hot → yellow → orange → red → ember
  const RAMP = [[1.0, 0.97, 0.75], [1.0, 0.82, 0.25], [1.0, 0.48, 0.08], [0.85, 0.16, 0.04], [0.35, 0.05, 0.02]];
  function ramp(k, out) {
    const f = Math.min(0.999, Math.max(0, k)) * (RAMP.length - 1);
    const i = Math.floor(f), t = f - i, a = RAMP[i], b = RAMP[i + 1];
    out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }

  class Particles {
    constructor(scene, cap, additive) {
      this.cap = cap; this.additive = additive;
      const A = (n) => new Float32Array(cap * n);
      this.p = A(3); this.v = A(3); this.c = A(3);
      this.life = A(1); this.max = A(1); this.size = A(1); this.grow = A(1);
      this.drag = A(1); this.grav = A(1); this.mode = new Uint8Array(cap);
      this.head = 0;
      this.gPos = A(3); this.gCol = A(3); this.gSize = A(1); this.gAlpha = A(1);
      const g = this.geo = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(this.gPos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('color', new THREE.BufferAttribute(this.gCol, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('size', new THREE.BufferAttribute(this.gSize, 1).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('alpha', new THREE.BufferAttribute(this.gAlpha, 1).setUsage(THREE.DynamicDrawUsage));
      this.uScale = { value: 400 };
      // Both systems use normal blending: solid cel-banded blobs read as
      // cartoon fire/smoke, where additive piles up into a white blow-out.
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, vertexColors: true, fog: false,
        blending: THREE.NormalBlending,
        uniforms: { scale: this.uScale },
        vertexShader: `attribute float size; attribute float alpha; varying vec3 vC; varying float vA; uniform float scale;
          void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vA = alpha * smoothstep(0.35, 1.5, -mv.z);      // nothing balloons over the lens
          gl_PointSize = min(size * scale / max(0.1, -mv.z), 360.0); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: additive
          ? `varying vec3 vC; varying float vA;
            void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0 || vA < 0.01) discard;
              float core = 1.0 - step(0.5, r);
              vec3 c = mix(vC, vec3(1.0, 0.96, 0.72), core * 0.5) * 1.35;
              gl_FragColor = vec4(c, vA * (1.0 - smoothstep(0.86, 1.0, r))); }`
          : `varying vec3 vC; varying float vA;
            void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0 || vA < 0.01) discard;
              float body = 1.0 - smoothstep(0.86, 1.0, r);
              float shade = mix(1.0, 0.78, step(0.62, r) * step(0.5, gl_PointCoord.y));   // cel shadow on the lower rim
              gl_FragColor = vec4(vC * shade, vA * body); }`,
      });
      this.points = new THREE.Points(g, mat);
      this.points.frustumCulled = false;
      this.points.renderOrder = additive ? 3 : 2;
      scene.add(this.points);
      this.n = 0;
      this._c = [0, 0, 0];
    }
    // mode 0: fixed colour; 1: fire ramp; 2: fire ramp starting hot, ends as smoke-grey
    spawn(x, y, z, vx, vy, vz, size, life, o = {}) {
      const i = this.head; this.head = (this.head + 1) % this.cap;
      const p = this.p, v = this.v, c = this.c;
      p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
      v[i * 3] = vx; v[i * 3 + 1] = vy; v[i * 3 + 2] = vz;
      this.life[i] = life; this.max[i] = life; this.size[i] = size;
      this.grow[i] = o.grow ?? 0; this.drag[i] = o.drag ?? 1; this.grav[i] = o.grav ?? 0;
      this.mode[i] = o.mode ?? 0;
      const col = o.color || [1, 1, 1];
      c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2];
    }
    update(dt) {
      const { p, v, c, life, max, size, grow, drag, grav, mode, gPos, gCol, gSize, gAlpha } = this;
      let n = 0;
      const rc = this._c;
      for (let i = 0; i < this.cap; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) continue;
        const d = Math.max(0, 1 - drag[i] * dt);
        const i3 = i * 3;
        v[i3] *= d; v[i3 + 1] = v[i3 + 1] * d + grav[i] * dt; v[i3 + 2] *= d;
        p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
        const k = 1 - life[i] / max[i];
        const o3 = n * 3;
        gPos[o3] = p[i3]; gPos[o3 + 1] = p[i3 + 1]; gPos[o3 + 2] = p[i3 + 2];
        if (mode[i] === 1) { ramp(k, rc); gCol[o3] = rc[0]; gCol[o3 + 1] = rc[1]; gCol[o3 + 2] = rc[2]; }
        else { gCol[o3] = c[i3]; gCol[o3 + 1] = c[i3 + 1]; gCol[o3 + 2] = c[i3 + 2]; }
        gSize[n] = size[i] * (1 + grow[i] * k) * (mode[i] === 1 ? (1 - 0.55 * k) : 1);
        gAlpha[n] = this.additive ? (1 - k * k * k) * 0.95 : (1 - k) * Math.min(1, k * 8) * 0.85;
        n++;
      }
      this.n = n;
      this.geo.setDrawRange(0, n);
      for (const a of ['position', 'color', 'size', 'alpha']) {
        const at = this.geo.attributes[a];
        at.updateRange.offset = 0; at.updateRange.count = n * at.itemSize;
        at.needsUpdate = true;
      }
    }
  }

  class FX {
    constructor(scene, camera) {
      this.scene = scene; this.camera = camera;
      this.add = new Particles(scene, 9000, true);
      this.smoke = new Particles(scene, 3500, false);
      // light pool
      this.lights = [];
      for (let i = 0; i < 6; i++) {
        const L = new THREE.PointLight(0xffffff, 0, 12, 1.6);
        L.userData = { t: 0, max: 1, peak: 0, follow: null };
        scene.add(L); this.lights.push(L);
      }
      this.li = 0;
      // scorch decals: dark discs on the ground
      const dg = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
      this.decals = new THREE.InstancedMesh(dg, new THREE.MeshBasicMaterial({ color: 0x1a120c, transparent: true, opacity: 0.55, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 120);
      this.decals.count = 0; this.decals.frustumCulled = false; this.decalI = 0;
      this.decals.renderOrder = 1;
      scene.add(this.decals);
      // glowing cores (fireballs etc.)
      this.coreGeo = new THREE.IcosahedronGeometry(1, 2);
      this.cores = [];
      this.shake = 0;
      this.effects = [];   // fn(dt) → alive
      this._m = new THREE.Matrix4();
      this.tmp = [0, 0, 0];
    }
    resize(h, fov) {
      const s = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
      this.add.uScale.value = s; this.smoke.uScale.value = s;
    }

    light(pos, color, peak, dist, life, follow) {
      const L = this.lights[this.li++ % this.lights.length];
      L.position.copy(pos); L.color.set(color); L.distance = dist;
      Object.assign(L.userData, { t: life, max: life, peak, follow: follow || null });
      L.intensity = peak;
      return L;
    }
    core(color, r) {
      let m = this.cores.find(c => !c.visible);
      if (!m) {
        m = new THREE.Mesh(this.coreGeo, new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true }));
        m.renderOrder = 4;
        this.scene.add(m); this.cores.push(m);
      }
      m.material.color.set(color).convertSRGBToLinear().multiplyScalar(2.6);
      m.material.opacity = 1;
      m.scale.setScalar(r); m.visible = true;
      return m;
    }
    freeCore(m) { if (m) m.visible = false; }

    // ----- spawners -----
    flame(p, vel, size, life, spread = 0.6) {
      this.add.spawn(p.x + (Math.random() - 0.5) * spread * size, p.y + (Math.random() - 0.5) * spread * size, p.z + (Math.random() - 0.5) * spread * size,
        vel.x, vel.y, vel.z, size, life, { mode: 1, drag: 1.6, grav: 3.5, grow: 0.4 });
    }
    sparks(p, n, speed, color = [1, 0.7, 0.25]) {
      for (let i = 0; i < n; i++) {
        const v = new V3(Math.random() - 0.5, Math.random() * 0.8 - 0.2, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
        this.add.spawn(p.x, p.y, p.z, v.x, v.y, v.z, 0.08 + Math.random() * 0.08, 0.4 + Math.random() * 0.5, { color, drag: 0.8, grav: -9 });
      }
    }
    puff(p, n, size, color = [0.32, 0.3, 0.3], spread = 1, rise = 1.2, life = 1.6) {
      for (let i = 0; i < n; i++) {
        this.smoke.spawn(p.x + (Math.random() - 0.5) * spread, p.y + (Math.random() - 0.5) * spread * 0.6, p.z + (Math.random() - 0.5) * spread,
          (Math.random() - 0.5) * 1.2, rise * (0.5 + Math.random()), (Math.random() - 0.5) * 1.2,
          size * (0.7 + Math.random() * 0.6), life * (0.7 + Math.random() * 0.6), { color, drag: 1.2, grow: 1.4 });
      }
    }
    dust(p, n, size, color = [0.62, 0.55, 0.45]) { this.puff(p, n, size, color, 1.5, 0.6, 1.2); }
    fireball(p, r, n = 40) {
      for (let i = 0; i < n; i++) {
        const v = new V3(Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5).normalize().multiplyScalar(r * (2 + Math.random() * 4));
        this.add.spawn(p.x, p.y, p.z, v.x, v.y + r, v.z, r * (0.35 + Math.random() * 0.4), 0.45 + Math.random() * 0.5, { mode: 1, drag: 3, grav: 2, grow: 0.9 });
      }
    }
    scorch(p, r) {
      const i = this.decalI++ % 120;
      this._m.compose(new V3(p.x, p.y + 0.05, p.z), new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), Math.random() * 6), new V3(r, 1, r));
      this.decals.setMatrixAt(i, this._m);
      this.decals.count = Math.min(120, Math.max(this.decals.count, i + 1));
      this.decals.instanceMatrix.needsUpdate = true;
    }
    kick(amount) { this.shake = Math.min(1.5, this.shake + amount); }

    update(dt) {
      for (let i = this.effects.length - 1; i >= 0; i--) {
        let alive = false;
        try { alive = this.effects[i](dt); } catch (e) { console.warn('[fx]', e); }
        if (!alive) this.effects.splice(i, 1);
      }
      for (const L of this.lights) {
        const u = L.userData;
        if (u.t <= 0) { L.intensity = 0; continue; }
        u.t -= dt;
        if (u.follow) L.position.copy(u.follow.position || u.follow);
        L.intensity = u.peak * Math.max(0, u.t / u.max) * (0.85 + Math.random() * 0.3);
      }
      this.add.update(dt); this.smoke.update(dt);
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
  }
  GAME.FX = FX;
  GAME.fireRamp = ramp;
})();
