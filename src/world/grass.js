// Wind-swept meadow around the player: ~40k instanced grass blades plus
// patches of pink / blue / white / yellow flowers, on a grid of 6 m cells that
// recycles as you move. Everything sways in rolling gusts on the GPU; blasts
// and air moves flatten it outward (push()). Blade colour comes from the
// terrain under it, so the field melts into the ground colours.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const CELL = 5, RAD = 6, SIDE = RAD * 2 + 1;
  const BLADES = 360, FLOWERS = 22;
  const NPUSH = 8;
  const FLOWER_COL = [0xff8fbf, 0xffb3d1, 0x8fb8ff, 0xb39cff, 0xffffff, 0xfff2a8, 0xff9a8a];

  const VS = `
    attribute vec3 iPos; attribute vec4 iData; attribute vec3 iCol; attribute float aPart;
    uniform float uTime; uniform vec2 uWind; uniform vec4 uPush[${NPUSH}];
    varying float vH; varying vec3 vCol; varying float vPart; varying float vFace;
    #include <fog_pars_vertex>
    void main(){
      vec3 p = position;
      float h = iData.x;
      float t = clamp(p.y, 0.0, 1.0);
      #ifdef BLADE
        p.x *= (1.0 - t * 0.88);
      #endif
      #ifdef BLADE
        p.y *= h;
      #else
        // stems scale with height; the bloom keeps its round shape on top
        p.y = aPart > 0.5 ? h + p.y : p.y * h;
        t = aPart > 0.5 ? 1.0 : t;
      #endif
      float c = cos(iData.y), s = sin(iData.y);
      p = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
      vec3 w = iPos + p;
      // rolling gusts sweep across the field, plus a per-blade flutter
      float ph = dot(iPos.xz, uWind) * 0.09 - uTime * 1.6;
      float gust = 0.5 + 0.5 * sin(ph) * sin(ph * 0.37 + 1.3);
      gust = gust * gust;
      float flutter = sin(uTime * 5.0 + iData.z * 40.0 + iPos.x * 0.7) * 0.12;
      vec2 bend = uWind * (0.18 + gust * 0.85 + flutter) + vec2(cos(iData.w), sin(iData.w)) * 0.18;
      for (int i = 0; i < ${NPUSH}; i++) {
        vec2 d = iPos.xz - uPush[i].xy;
        float l = length(d) + 1e-3;
        float k = uPush[i].w * (1.0 - smoothstep(0.0, uPush[i].z, l));
        bend += d / l * k * 2.2;
      }
      float bl = length(bend);
      if (bl > 1.6) bend *= 1.6 / bl;
      float b = t * t;
      w.xz += bend * b * h;
      w.y -= min(bl, 1.6) * b * h * 0.38;
      vH = t; vCol = iCol; vPart = aPart; vFace = iData.z;
      vec4 mvPosition = viewMatrix * vec4(w, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`;
  const FS = `
    uniform float uLight; uniform vec3 uTipTint; uniform vec3 uStem;
    varying float vH; varying vec3 vCol; varying float vPart; varying float vFace;
    #include <fog_pars_fragment>
    void main(){
      vec3 col;
      #ifdef BLADE
        vec3 base = vCol * 0.5;
        vec3 tip = mix(vCol * 1.12, uTipTint, 0.1 + 0.18 * vFace);
        col = mix(base, tip, smoothstep(0.0, 1.0, vH)) * uLight;
      #else
        col = vPart > 0.5 ? vCol * uLight * 1.25 : uStem * uLight * (0.6 + 0.4 * vH);
      #endif
      gl_FragColor = vec4(col, 1.0);
      #include <fog_fragment>
    }`;

  function bladeGeo() {
    // 3 segments, 7 verts: x in ±0.5 (scaled by width), y 0..1
    const W = 0.075, ys = [0, 0.33, 0.66, 1];
    const pos = [], idx = [];
    for (let i = 0; i < 3; i++) { pos.push(-W / 2, ys[i], 0, W / 2, ys[i], 0); }
    pos.push(0, 1, 0);
    for (let i = 0; i < 2; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    idx.push(4, 5, 6);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(7).fill(0), 1));
    g.setIndex(idx);
    return g;
  }
  function flowerGeo() {
    // a stem (thin quad) and a little faceted bloom on top (in units of height)
    const pos = [], part = [], idx = [];
    const sw = 0.012;
    pos.push(-sw, 0, 0, sw, 0, 0, -sw, 0.92, 0, sw, 0.92, 0); part.push(0, 0, 0, 0);
    idx.push(0, 1, 3, 0, 3, 2);
    const o = new THREE.IcosahedronGeometry(0.075, 0);
    const pa = o.attributes.position;
    const b = pos.length / 3;
    for (let i = 0; i < pa.count; i++) { pos.push(pa.getX(i) * 1.2, pa.getY(i) * 0.8, pa.getZ(i) * 1.2); part.push(1); idx.push(b + i); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
    g.setIndex(idx);
    return g;
  }

  class Grass {
    constructor(scene, terrain, world) {
      this.T = terrain; this.world = world;
      this.cells = new Map();          // "cx,cz" → slot
      this.free = [];
      this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uWind: { value: new THREE.Vector2(0.82, 0.57) },
        uPush: { value: Array.from({ length: NPUSH }, () => new THREE.Vector4(0, 0, 1, 0)) },
        uLight: { value: 1.0 }, uTipTint: { value: new THREE.Color(0xe8f59a).convertSRGBToLinear() },
        uStem: { value: new THREE.Color(0x4f8f3a).convertSRGBToLinear() },
      }]);
      const mk = (geo, per, defines) => {
        const n = SIDE * SIDE * per;
        const iPos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        const iData = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
        const iCol = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        for (const a of [iPos, iData, iCol]) a.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('iPos', iPos); geo.setAttribute('iData', iData); geo.setAttribute('iCol', iCol);
        geo.instanceCount = n;
        const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, uniforms: this.uniforms, defines, fog: true, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { mesh, iPos, iData, iCol, per, dirty: false };
      };
      this.blades = mk(bladeGeo(), BLADES, { BLADE: 1 });
      this.flowers = mk(flowerGeo(), FLOWERS, {});
      for (let i = 0; i < SIDE * SIDE; i++) this.free.push(i);
      this.pushes = [];
      this.center = null;
      this.builtSeen = -1;
      this.queue = [];
      this._c = new THREE.Color();
    }

    // a blast / gust flattens the grass outward from (x,z)
    push(x, z, r, k = 1, life = 1.1) {
      if (this.pushes.length >= NPUSH - 1) this.pushes.shift();
      this.pushes.push({ x, z, r, k, life, t: 0 });
    }

    _hash(a, b, c) { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

    _fill(slot, cx, cz) {
      const T = this.T, W = this.world, col = this._c;
      const houses = [];
      for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const ch = W.chunkAt(cx * CELL + dx * CELL - (dx ? 1 : 0), cz * CELL + dz * CELL - (dz ? 1 : 0));
        if (ch && ch.villages) for (const h of ch.villages) if (!houses.includes(h)) houses.push(h);
      }
      let seed = (cx * 73856093) ^ (cz * 19349663);
      const rnd = () => { seed = (seed * 1103515245 + 12345) | 0; return ((seed >>> 8) & 0xffffff) / 16777216; };
      const B = this.blades, F = this.flowers;
      const bp = B.iPos.array, bd = B.iData.array, bc = B.iCol.array;
      for (let i = 0; i < BLADES; i++) {
        const k = slot * BLADES + i;
        const x = cx * CELL + rnd() * CELL, z = cz * CELL + rnd() * CELL;
        const y = T.surface(x, z);
        const lush = 0.5 + 0.5 * T.n2.n2(x / 23, z / 23);
        let h = (0.26 + rnd() * 0.34) * (0.6 + lush * 0.75);
        const nrm = T.normalAt(x, z);
        if (y < T.WATER + 0.55 || y > 24 || nrm.y < 0.66 || T.lane(x, z) > 0.48) h = 0;
        for (const hs of houses) if (Math.hypot(hs.x - x, hs.z - z) < hs.rad - 1.4) { h = 0; break; }
        bp[k * 3] = x; bp[k * 3 + 1] = y - 0.03; bp[k * 3 + 2] = z;
        bd[k * 4] = h; bd[k * 4 + 1] = rnd() * 6.283; bd[k * 4 + 2] = rnd(); bd[k * 4 + 3] = rnd() * 6.283;
        T.color(x, z, y, 1 - nrm.y, col).convertSRGBToLinear();
        bc[k * 3] = col.r; bc[k * 3 + 1] = col.g; bc[k * 3 + 2] = col.b;
      }
      // flowers: clumped in patches where a slow noise is high
      const fp = F.iPos.array, fd = F.iData.array, fc = F.iCol.array;
      const patch = T.n3.n2((cx + 0.5) * CELL / 34, (cz + 0.5) * CELL / 34);
      const verge = Math.abs((cx + 0.5) * CELL - T.laneX((cz + 0.5) * CELL)) < 8 && cz < 1 && cz > -13;
      const want = verge ? FLOWERS : Math.round(FLOWERS * Math.min(1, Math.max(0.15, patch * 1.4 + 0.45)));
      const hue = FLOWER_COL[Math.floor(this._hash(cx >> 1, cz >> 1, 7) * FLOWER_COL.length)];
      const hue2 = FLOWER_COL[Math.floor(this._hash(cx, cz, 3) * FLOWER_COL.length)];
      const ax = cx * CELL + rnd() * CELL, az = cz * CELL + rnd() * CELL;
      for (let i = 0; i < FLOWERS; i++) {
        const k = slot * FLOWERS + i;
        const sp = rnd() < 0.6 ? 2.2 : CELL;
        const x = rnd() < 0.6 ? ax + (rnd() - 0.5) * sp * 2 : cx * CELL + rnd() * CELL;
        const z = sp < CELL ? az + (rnd() - 0.5) * sp * 2 : cz * CELL + rnd() * CELL;
        const y = T.surface(x, z);
        let h = 0.45 + rnd() * 0.35;
        if (i >= want || T.lane(x, z) > 0.3 || y < T.WATER + 0.6 || y > 22 || T.normalAt(x, z).y < 0.85) h = 0;
        for (const hs of houses) if (Math.hypot(hs.x - x, hs.z - z) < hs.rad - 1.4) { h = 0; break; }
        fp[k * 3] = x; fp[k * 3 + 1] = y - 0.02; fp[k * 3 + 2] = z;
        fd[k * 4] = h; fd[k * 4 + 1] = rnd() * 6.283; fd[k * 4 + 2] = rnd(); fd[k * 4 + 3] = rnd() * 6.283;
        col.setHex(rnd() < 0.7 ? hue : hue2).convertSRGBToLinear();
        fc[k * 3] = col.r; fc[k * 3 + 1] = col.g; fc[k * 3 + 2] = col.b;
      }
      B.dirty = F.dirty = true;
    }

    update(dt, p) {
      const U = this.uniforms;
      U.uTime.value += dt;
      if (GAME.windTime) GAME.windTime.value = U.uTime.value;
      // pushes fade out; slot 0 is always the player's feet
      const arr = U.uPush.value;
      arr[0].set(p.x, p.z, 1.1, 0.35);
      this.pushes = this.pushes.filter(q => (q.t += dt) < q.life);
      for (let i = 1; i < NPUSH; i++) {
        const q = this.pushes[i - 1];
        if (!q) { arr[i].w = 0; continue; }
        const a = q.t / q.life, env = Math.min(1, q.t / 0.08) * (1 - a) * (1 - a);
        arr[i].set(q.x, q.z, q.r * (0.6 + 0.6 * Math.min(1, q.t * 4)), q.k * env);
      }
      // which cells should exist
      const pcx = Math.floor(p.x / CELL), pcz = Math.floor(p.z / CELL);
      // a chunk (and its houses) appeared: refill the cells it covers
      const fresh = [];
      if (this.world.built !== this.builtSeen) {
        this.builtSeen = this.world.built;
        this.seen = this.seen || new Set();
        for (const ch of this.world.chunks.values()) if (!this.seen.has(ch.key)) { this.seen.add(ch.key); fresh.push(ch); }
        for (const k of this.seen) if (!this.world.chunks.has(k)) this.seen.delete(k);
      }
      const rebuildAll = fresh.length > 0;
      if (!this.center || this.center.x !== pcx || this.center.z !== pcz || rebuildAll) {
        this.center = { x: pcx, z: pcz };
        const keep = new Set();
        for (let dz = -RAD; dz <= RAD; dz++) for (let dx = -RAD; dx <= RAD; dx++) keep.add((pcx + dx) + ',' + (pcz + dz));
        for (const [k, slot] of this.cells) if (!keep.has(k)) { this.cells.delete(k); this.free.push(slot); this._hide(slot); }
        for (const k of keep) if (!this.cells.has(k)) { const slot = this.free.pop(); this.cells.set(k, slot); this.queue.push(k); }
        const CH = this.T.CHUNK;
        if (rebuildAll) for (const k of this.cells.keys()) {
          if (this.queue.includes(k)) continue;
          const [a, b] = k.split(',').map(Number);
          if (fresh.some(ch => a * CELL < (ch.cx + 1) * CH && a * CELL + CELL > ch.cx * CH && b * CELL < (ch.cz + 1) * CH && b * CELL + CELL > ch.cz * CH)) this.queue.push(k);
        }
        // nearest first
        this.queue.sort((a, b) => this._d(a, pcx, pcz) - this._d(b, pcx, pcz));
      }
      let n = 0;
      const budget = this.queue.length > 60 ? 40 : 16;
      while (this.queue.length && n < budget) {
        const k = this.queue.shift();
        const slot = this.cells.get(k);
        if (slot === undefined) continue;
        const [cx, cz] = k.split(',').map(Number);
        this._fill(slot, cx, cz); n++;
      }
      for (const L of [this.blades, this.flowers]) if (L.dirty) { L.iPos.needsUpdate = L.iData.needsUpdate = L.iCol.needsUpdate = true; L.dirty = false; }
    }
    _d(k, x, z) { const [a, b] = k.split(',').map(Number); return Math.abs(a - x) + Math.abs(b - z); }
    _hide(slot) {
      for (const L of [this.blades, this.flowers]) {
        const d = L.iData.array;
        for (let i = 0; i < L.per; i++) d[(slot * L.per + i) * 4] = 0;
        L.dirty = true;
      }
    }
  }
  GAME.Grass = Grass;
})();
