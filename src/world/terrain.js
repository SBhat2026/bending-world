// Endless terrain: a deterministic height function (hills, ridged mountains,
// carved rivers, lake basins) sampled into 48 m chunks — a faceted toon mesh
// plus a matching Rapier trimesh collider per chunk.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const CHUNK = 48, RES = 24, CELL = CHUNK / RES;
  const WATER = 0;
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;

  class Terrain {
    constructor(seed) {
      this.seed = seed;
      this.n = new GAME.Simplex(seed);
      this.n2 = new GAME.Simplex(seed ^ 0x5bd1e995);
      this.n3 = new GAME.Simplex(seed ^ 0x27d4eb2f);
      this.CHUNK = CHUNK; this.RES = RES; this.CELL = CELL; this.WATER = WATER;
      // the spawn: pull terrain near the origin up into a gentle meadow
      this.spawn = { x: 0, z: 0 };
    }

    // raw continuous height
    height(x, z) {
      const n = this.n;
      const wx = x + 38 * n.n2(x / 310, z / 310 + 7.1), wz = z + 38 * n.n2(x / 310 + 3.3, z / 310);
      const cont = n.fbm(wx / 430, wz / 430, 3);
      const hills = n.fbm(wx / 115, wz / 115, 4);
      const rid = 1 - Math.abs(this.n2.n2(wx / 170, wz / 170));
      // mountains stay a backdrop: rolling hills around the start, peaks further out
      const dsp = Math.hypot(x - this.spawn.x, z - this.spawn.z);
      const mmask = ss(0.12, 0.55, cont) * (0.15 + 0.85 * ss(60, 150, dsp));
      let h = 5.5 + cont * 9 + hills * 4.5 + rid * rid * rid * mmask * 30;
      // soft terraces on the high ground
      // (gentle: strong terraces read as jagged cliff walls, not rolling storybook hills)
      if (h > 12) { const tz = 4; const f = h / tz, fl = Math.floor(f); h = lerp(h, (fl + ss(0.2, 0.8, f - fl)) * tz, 0.22); }
      // lake basins
      h -= ss(-0.32, -0.62, cont) * 13;
      // rivers: zero-crossings of a warped noise
      const r = Math.abs(this.n3.n2(wx / 270 + 11, wz / 270 - 5) + 0.15 * this.n3.n2(wx / 60, wz / 60));
      const bank = ss(0.018, 0.075, r);
      h = lerp(Math.min(h, -1.4), h, bank);
      // spawn meadow: flatten toward 3 m within ~30 m of the spawn
      const ds = Math.hypot(x - this.spawn.x, z - this.spawn.z);
      const k = 1 - ss(18, 46, ds);
      if (k > 0) h = lerp(h, 3 + hills * 0.8, k);
      // A millpond and an open meadow anchor the first walk into the village.
      const pond = Math.hypot((x + 15) / 11, (z + 22) / 8);
      h = lerp(h, -1.4 + pond * 1.15, 1 - ss(0.64, 1.59, pond));
      const mound = Math.exp(-((x - 15) ** 2 / 169 + (z + 43) ** 2 / 160));
      h += mound * 2.65;
      return h;
    }

    // the exact surface of the meshed terrain (triangles of the grid)
    surface(x, z) {
      const gx = x / CELL, gz = z / CELL;
      const ix = Math.floor(gx), iz = Math.floor(gz);
      const fx = gx - ix, fz = gz - iz;
      const h00 = this.hc(ix, iz), h10 = this.hc(ix + 1, iz), h01 = this.hc(ix, iz + 1), h11 = this.hc(ix + 1, iz + 1);
      // triangles split along (0,0)-(1,1)
      if (fx > fz) return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
      return h00 + (h11 - h01) * fx + (h01 - h00) * fz;
    }
    // cached height at grid corners
    hc(ix, iz) {
      const key = ix * 1048576 + iz;
      const c = this._hcache || (this._hcache = new Map());
      let v = c.get(key);
      if (v === undefined) {
        v = this.height(ix * CELL, iz * CELL);
        if (c.size > 300000) c.clear();
        c.set(key, v);
      }
      return v;
    }
    normalAt(x, z, out) {
      const e = 1;
      const hx = this.surface(x + e, z) - this.surface(x - e, z);
      const hz = this.surface(x, z + e) - this.surface(x, z - e);
      return (out || new THREE.Vector3()).set(-hx, 2 * e, -hz).normalize();
    }
    isWater(x, z) { return this.surface(x, z) < WATER + 0.25; }

    laneX(z) { return 8 * Math.sin(-z / 24) + 0.7 * Math.sin(z * 0.11); }
    lane(x, z) {
      const distance = Math.abs(x - this.laneX(z));
      return (1 - ss(1.25, 2.9, distance)) * ss(9, 0, z) * ss(-77, -61, z);
    }

    // biome colour for a vertex
    color(x, z, h, slope, out) {
      const v = this.n2.n2(x / 40, z / 40) * 0.5 + 0.5;
      if (h < WATER + 0.6) return out.setRGB(0.93, 0.87, 0.68);           // sand
      if (h > 31 && slope < 0.5) return out.setRGB(0.95, 0.96, 0.98);      // snow caps
      // rock: warm painted stone, faded in by steepness/height instead of a hard edge
      const rock = Math.max(ss(0.8, 1.05, slope), ss(25, 30, h));
      if (rock >= 1) return out.setRGB(0.47 + v * 0.06, 0.47 + v * 0.05, 0.4);
      // grass: two greens + dry patches
      const dry = ss(0.55, 0.8, this.n3.n2(x / 90, z / 90) * 0.5 + 0.5);
      // lush meadow greens, a little blue-green in the hollows, sunny yellow-green on top
      out.setRGB(lerp(0.36, 0.26, v), lerp(0.66, 0.55, v), lerp(0.2, 0.22, v));
      if (dry > 0) out.lerp(new THREE.Color(0.8, 0.8, 0.4), dry * 0.35);
      const lane = this.lane(x, z);
      if (lane > 0) out.lerp(new THREE.Color(0.69 + v * 0.08, 0.53 + v * 0.08, 0.35 + v * 0.06), lane);
      if (rock > 0) out.lerp(new THREE.Color(0.47 + v * 0.06, 0.47 + v * 0.05, 0.4), rock);
      return out;
    }

    // build mesh + collider data for chunk (cx, cz)
    buildChunk(cx, cz) {
      const N = RES + 1;
      const pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3);
      const ox = cx * CHUNK, oz = cz * CHUNK;
      const c = new THREE.Color();
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const ix = cx * RES + i, iz = cz * RES + j;
        const h = this.hc(ix, iz);
        const k = (j * N + i) * 3;
        pos[k] = i * CELL; pos[k + 1] = h; pos[k + 2] = j * CELL;
        const sx = this.hc(ix + 1, iz) - this.hc(ix - 1, iz), sz = this.hc(ix, iz + 1) - this.hc(ix, iz - 1);
        const slope = Math.hypot(sx, sz) / (2 * CELL);
        // analytic smooth normal from the height grid: seamless across chunks
        const nl = Math.hypot(sx, 2 * CELL, sz);
        nor[k] = -sx / nl; nor[k + 1] = 2 * CELL / nl; nor[k + 2] = -sz / nl;
        this.color(ox + i * CELL, oz + j * CELL, h, slope, c).convertSRGBToLinear();
        col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
      }
      const idx = new Uint32Array(RES * RES * 6);
      let q = 0;
      for (let j = 0; j < RES; j++) for (let i = 0; i < RES; i++) {
        const a = j * N + i, b = a + 1, d = a + N, e = d + 1;
        // split along (0,0)-(1,1) to match surface()
        idx[q++] = a; idx[q++] = d; idx[q++] = e;
        idx[q++] = a; idx[q++] = e; idx[q++] = b;
      }
      // soft painted look: smooth normals across the grid (computed while indexed)
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      const flat = g.toNonIndexed();
      flat.computeBoundingSphere();
      g.dispose();
      return { geo: flat, verts: pos, indices: idx, ox, oz };
    }
  }
  GAME.Terrain = Terrain;
})();
