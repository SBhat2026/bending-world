// Chunk streaming + procedural scenery. Each 48 m chunk owns its terrain mesh,
// trimesh collider and props (houses built from pre-fractured blocks, trees,
// boulders), all generated from hash(seed, cx, cz) — so a chunk you walk away
// from and come back to is the same place, minus whatever you destroyed.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const V3 = THREE.Vector3;
  const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const PAL = {
    plaster: [0xf6ecd8, 0xf2e4c8, 0xfaf3e6, 0xeedcbc],
    stone: [0xa79f92, 0x9a9387, 0xb3ab9c],
    tower: [0xd6cdb9, 0xc9c0ac, 0xe0d8c6, 0xbfb6a2],
    wood: [0x5a3a26, 0x4e321f, 0x684429],
    roof: [0xb8392b, 0xa83228, 0xc4452f, 0x9a2f2a, 0xb94a33],
    flag: [0xd2453a, 0x3e6fc4, 0xe0b43a, 0x7d4fb0],
    leaf: [0x6cc04e, 0x5eb247, 0x82cc55, 0x97d35a, 0x58a84e],
    pine: [0x3a8a55, 0x34804e, 0x45955e],
    bark: [0xa57850, 0x946a46, 0xb5875c],   // warm, light: canopy shade + toon ramp darken it a lot
    rock: [0xa8a296, 0x9a9488, 0xb4ad9f],
    blossom: [0xf2a5c0, 0xf7c1d4],
  };
  const pick = (r, a) => a[(r() * a.length) | 0];

  function toonGrad() {
    // soft storybook ramp: linear-filtered, so light wraps smoothly with a hint of banding
    const d = new Uint8Array([138, 172, 205, 235, 255]);   // light painterly shade (low steps went near-black under trees)
    const t = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  }

  // faceted look: split vertices so every face gets its own normal
  function facet(geo) { const g = geo.index ? geo.toNonIndexed() : geo; g.computeVertexNormals(); return g; }

  class World {
    constructor(game) {
      this.game = game;
      this.scene = game.scene; this.phys = game.phys; this.terrain = game.terrain;
      this.seed = game.seed;
      this.radius = 2;
      this.chunks = new Map();
      this.memory = new Map();    // chunk key → { gone:Set(prop keys) }
      this.grad = toonGrad();
      GAME.toonGrad = this.grad;
      const toon = (o) => new THREE.MeshToonMaterial(Object.assign({ color: 0xffffff, gradientMap: this.grad }, o));
      this.terrainMat = toon({ vertexColors: true });
      const S = this.scene;
      this.pools = {
        box: new GAME.InstPool(S, new THREE.BoxGeometry(1, 1, 1), toon({}), 18000),
        cyl: new GAME.InstPool(S, new THREE.CylinderGeometry(1, 1, 1, 14), toon({}), 400),
        trunk: new GAME.InstPool(S, new THREE.CylinderGeometry(0.42, 0.5, 1, 7).translate(0, 0.5, 0), toon({}), 2600),
        blob: new GAME.InstPool(S, new THREE.IcosahedronGeometry(1, 3), toon({}), 7000),
        cone: new GAME.InstPool(S, facet(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0)), toon({}), 3000),
        rock: new GAME.InstPool(S, new THREE.DodecahedronGeometry(1, 1), toon({}), 1600),
      };
      this.queue = [];
      this.built = 0;
      this.phys.onRelease = (e) => {
        if (e.chunk && e.key !== null) {
          const m = this.memory.get(e.chunk.key) || { gone: new Set() };
          m.gone.add(e.key); this.memory.set(e.chunk.key, m);
        }
      };
    }
    key(cx, cz) { return cx + ',' + cz; }

    // stream chunks around p; builds at most `budget` chunks per call
    update(p, budget = 1) {
      const T = this.terrain, CH = T.CHUNK;
      const pcx = Math.floor(p.x / CH), pcz = Math.floor(p.z / CH);
      const want = [];
      for (let dz = -this.radius; dz <= this.radius; dz++) for (let dx = -this.radius; dx <= this.radius; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        if (!this.chunks.has(this.key(cx, cz))) {
          // distance from the player to the chunk's centre
          const d = Math.hypot((cx + 0.5) * CH - p.x, (cz + 0.5) * CH - p.z);
          want.push({ cx, cz, d });
        }
      }
      want.sort((a, b) => a.d - b.d);
      let n = 0;
      for (const w of want) { if (n >= budget) break; this.build(w.cx, w.cz); n++; }
      // unload far chunks (hysteresis: radius + 1)
      for (const [k, ch] of this.chunks) {
        if (Math.abs(ch.cx - pcx) > this.radius + 1 || Math.abs(ch.cz - pcz) > this.radius + 1) this.unload(ch);
      }
      for (const pl of Object.values(this.pools)) pl.flush();
      return want.length - n;    // chunks still missing
    }

    build(cx, cz) {
      const t0 = performance.now();
      const T = this.terrain, P = this.phys, R = P.R;
      const key = this.key(cx, cz);
      const data = T.buildChunk(cx, cz);
      const mesh = new THREE.Mesh(data.geo, this.terrainMat);
      mesh.position.set(data.ox, 0, data.oz);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      const body = P.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(data.ox, 0, data.oz));
      const col = P.world.createCollider(R.ColliderDesc.trimesh(data.verts, data.indices).setFriction(0.9), body);
      const ch = { cx, cz, key, mesh, body, col, ents: [], enemies: [], villages: [] };
      P.byCollider.set(col.handle, { kind: 'ground', ground: true });
      this.chunks.set(key, ch);
      this._populate(ch);
      this.built++;
      ch.buildMs = performance.now() - t0;
      if (this.game.enemies) this.game.enemies.onChunk(ch, GAME.rng(GAME.hash(this.seed, cx, cz, 99)));
      return ch;
    }

    unload(ch) {
      const P = this.phys;
      for (const e of ch.ents) P.remove(e);
      ch.ents.length = 0;
      if (this.game.enemies) this.game.enemies.onUnload(ch);
      P.byCollider.delete(ch.col.handle);
      P.world.removeRigidBody(ch.body);
      this.scene.remove(ch.mesh); ch.mesh.geometry.dispose();
      this.chunks.delete(ch.key);
    }

    chunkAt(x, z) {
      const CH = this.terrain.CHUNK;
      return this.chunks.get(this.key(Math.floor(x / CH), Math.floor(z / CH)));
    }

    // ---------- props ----------
    _populate(ch) {
      const T = this.terrain, CH = T.CHUNK;
      const r = GAME.rng(GAME.hash(this.seed, ch.cx, ch.cz));
      const mem = this.memory.get(ch.key);
      const gone = mem ? mem.gone : null;
      let k = 0;
      // every prop gets a stable key; destroyed ones are skipped on rebuild
      const ctx = { ch, r, gone, nextKey: () => k++, houses: [] };
      const ox = ch.cx * CH, oz = ch.cz * CH;
      // villages: a low-frequency "settlement" field, plus guaranteed ones by the spawn
      const vn = T.n3.n2((ch.cx + 0.5) / 5.3, (ch.cz + 0.5) / 5.3);
      const forced = (ch.cx === 0 && ch.cz === -1) || (ch.cx === -1 && ch.cz === -1);
      if (vn > 0.32 || forced) {
        const tries = 26, want = 2 + ((r() * 4) | 0);
        for (let i = 0; i < tries && ctx.houses.length < want; i++) {
          const x = ox + 7 + r() * (CH - 14), z = oz + 7 + r() * (CH - 14);
          const W = 5 + ((r() * 3) | 0) * 1.5, D = 4.5 + ((r() * 2) | 0) * 1.5;
          const rad = Math.hypot(W, D) / 2 + 2.2;
          if (Math.hypot(x - T.spawn.x, z - T.spawn.z) < 12 + rad) continue;
          if (z > -74 && z < 9 && Math.abs(x - T.laneX(z)) < rad + 1) continue;
          if (ctx.houses.some(h => Math.hypot(h.x - x, h.z - z) < h.rad + rad)) continue;
          const hs = [T.surface(x - W / 2, z - D / 2), T.surface(x + W / 2, z - D / 2), T.surface(x - W / 2, z + D / 2), T.surface(x + W / 2, z + D / 2), T.surface(x, z)];
          const lo = Math.min(...hs), hi = Math.max(...hs);
          if (lo < T.WATER + 0.7 || hi - lo > 1.6) continue;
          // face roughly toward the village centre / spawn with a little jitter
          const yaw = Math.round(r() * 4) * Math.PI / 2 + (r() - 0.5) * 0.3;
          ctx.houses.push({ x, z, rad });
          this.house(ctx, x, z, W, D, yaw, lo, hi);
        }
        // a stone watchtower with a flag in about half the villages
        if (forced && ch.cx === 0 || r() < 0.45) {
          for (let i = 0; i < 20; i++) {
            const x = ox + 9 + r() * (CH - 18), z = oz + 9 + r() * (CH - 18), R = 2.3 + r() * 0.5, rad = R + 2.5;
            if (Math.hypot(x - T.spawn.x, z - T.spawn.z) < 16 + rad) continue;
            if (z > -74 && z < 9 && Math.abs(x - T.laneX(z)) < rad + 1) continue;
            if (ctx.houses.some(h => Math.hypot(h.x - x, h.z - z) < h.rad + rad)) continue;
            const hs = [0, 1, 2, 3, 4, 5].map(k => T.surface(x + Math.cos(k * 1.05) * R, z + Math.sin(k * 1.05) * R));
            const lo = Math.min(...hs), hi = Math.max(...hs);
            if (lo < T.WATER + 0.7 || hi - lo > 1.4) continue;
            ctx.houses.push({ x, z, rad });
            this.tower(ctx, x, z, R, lo, hi, Math.atan2(T.spawn.x - x, T.spawn.z - z));
            break;
          }
        }
      }
      ch.villages = ctx.houses;
      // trees: jittered grid, density from a forest field
      const step = 5.5;
      for (let gz = 0; gz < CH; gz += step) for (let gx = 0; gx < CH; gx += step) {
        const x = ox + gx + r() * step, z = oz + gz + r() * step;
        const f = T.n.n2(x / 95, z / 95) * 0.6 + T.n2.n2(x / 30, z / 30) * 0.4;
        const roll = r(), kind = r(), sz = r(), c1 = r(), c2 = r();
        if (f < -0.05 || roll > 0.25 + f * 0.9) continue;
        if (T.lane(x, z) > 0.32) continue;
        const h = T.surface(x, z);
        if (h < T.WATER + 0.6 || h > 30) continue;
        if (ctx.houses.some(hh => Math.hypot(hh.x - x, hh.z - z) < hh.rad + 0.5)) continue;
        if (Math.hypot(x - T.spawn.x, z - T.spawn.z) < 7) continue;
        const nrm = T.normalAt(x, z);
        if (nrm.y < 0.78) continue;
        this.tree(ctx, x, h, z, h > 14 || (h > 9 && kind < 0.3) ? 'pine' : kind > 0.9 ? 'blossom' : 'round', sz, c1, c2);
      }
      // boulders
      const nr = (r() * 4) | 0;
      for (let i = 0; i < nr; i++) {
        const x = ox + r() * CH, z = oz + r() * CH, s = 0.6 + r() * r() * 2.2, c = r();
        if (ctx.houses.some(hh => Math.hypot(hh.x - x, hh.z - z) < hh.rad + s)) continue;
        if (Math.hypot(x - T.spawn.x, z - T.spawn.z) < 6) continue;
        this.rock(ctx, x, T.surface(x, z), z, s, c);
      }
    }

    _ent(ctx, kind) {
      const key = ctx.nextKey();
      if (ctx.gone && ctx.gone.has(key)) return null;
      const e = new GAME.Entity(kind);
      e.chunk = ctx.ch; e.key = key;
      ctx.ch.ents.push(e);
      return e;
    }

    // A house from pre-fractured blocks. Local frame: x along the front
    // (width W), z depth (D), door in the front wall (−z).
    house(ctx, x, z, W, D, yaw, lo, hi) {
      const P = this.phys, pools = this.pools, r = ctx.r;
      const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), yaw);
      const base = hi + 0.05;
      const toW = (lx, ly, lz) => new V3(lx, ly, lz).applyQuaternion(q).add(new V3(x, 0, z));
      const plaster = C(pick(r, PAL.plaster)), stone = C(pick(r, PAL.stone)), wood = C(pick(r, PAL.wood));
      const roofC = C(pick(r, PAL.roof));
      const T = 0.34, ROWS = 3;
      const mk = (kind, lx, ly, lz, hx, hy, hz, color, extraQ, o = {}) => {
        const e = this._ent(ctx, kind);
        if (!e) return null;
        const qq = extraQ ? q.clone().multiply(extraQ) : q;
        P.createEntity(e, { pos: toW(lx, ly, lz), quat: qq, shapes: [{ t: 'box', hx, hy, hz }], density: o.density ?? 700 });
        P.addPart(e, pools.box, new THREE.Matrix4().makeScale(hx * 2, hy * 2, hz * 2), color);
        P.syncParts(e);
        e.tough = o.tough ?? 5; e.flammable = o.flam ?? 0.6; e.size = Math.max(hx, hy, hz) * 2;
        e.mat = o.mat || 'plaster';
        return e;
      };
      // foundation slab (very tough)
      const fh = base - lo + 0.5;
      mk('found', 0, base - fh / 2, 0, W / 2 + 0.25, fh / 2, D / 2 + 0.25, stone, null, { tough: 60, flam: 0, density: 2000, mat: 'stone' });
      const walls = [];    // walls[w][row][i]
      const sides = [
        { len: W + T, n: Math.max(3, Math.round(W / 1.5)), at: (u) => [u, -D / 2], rot: 0, front: true },
        { len: W + T, n: Math.max(3, Math.round(W / 1.5)), at: (u) => [u, D / 2], rot: 0 },
        { len: D - T, n: Math.max(2, Math.round(D / 1.5)), at: (u) => [-W / 2, u], rot: Math.PI / 2 },
        { len: D - T, n: Math.max(2, Math.round(D / 1.5)), at: (u) => [W / 2, u], rot: Math.PI / 2 },
      ];
      const yq90 = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), Math.PI / 2);
      sides.forEach((s, wi) => {
        const rows = [];
        const L = s.len / s.n;
        for (let row = 0; row < ROWS; row++) {
          const line = [];
          for (let i = 0; i < s.n; i++) {
            const mid = (s.n - 1) / 2;
            const door = s.front && (row < 2) && Math.abs(i - mid) < 0.6;
            const win = !s.front && wi < 2 && row === 1 && s.n >= 4 && (i === 1 || i === s.n - 2);
            const win2 = wi >= 2 && row === 1 && s.n >= 3 && i === Math.floor(mid);
            if (door || win || win2) { line.push(null); continue; }
            const u = -s.len / 2 + L * (i + 0.5);
            const [lx, lz] = s.at(u);
            const color = row === 0 ? stone : plaster;
            const e = mk('block', lx, base + 0.5 + row, lz, L / 2 - 0.012, 0.495, T / 2, color, s.rot ? yq90 : null,
              { tough: row === 0 ? 6 : 4.5, flam: row === 0 ? 0 : 0.5, mat: row === 0 ? 'stone' : 'plaster' });
            // timber framing: dark beams ride on each plaster block (they break with it)
            if (e && row > 0) {
              const bw = 0.13, dz = T + 0.05;
              P.addPart(e, pools.box, new THREE.Matrix4().compose(new V3(L / 2 - bw / 2, 0, 0), new THREE.Quaternion(), new V3(bw, 0.99, dz)), wood);
              P.addPart(e, pools.box, new THREE.Matrix4().compose(new V3(0, row === 1 ? -0.44 : 0.44, 0), new THREE.Quaternion(), new V3(L, bw, dz)), wood);
              if (row === 1 && r() < 0.4) {
                const a = Math.atan2(0.85, L * 0.85) * (r() < 0.5 ? 1 : -1);
                P.addPart(e, pools.box, new THREE.Matrix4().compose(new V3(0, 0, 0), new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), a), new V3(Math.hypot(L * 0.85, 0.85), bw * 0.8, dz)), wood);
              }
              P.syncParts(e);
            }
            line.push(e);
          }
          rows.push(line);
        }
        walls.push(rows);
      });
      // supports: below + left/right neighbours in the same row
      for (const rows of walls) for (let row = 1; row < ROWS; row++) for (let i = 0; i < rows[row].length; i++) {
        const e = rows[row][i]; if (!e) continue;
        const sup = [rows[row - 1][i], rows[row][i - 1], rows[row][i + 1]].filter(Boolean);
        e.supportedBy = sup; for (const s of sup) s.supports.push(e);
        e.needSupport = 1;
      }
      // corner posts
      const posts = [];
      for (const [px, pz] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) {
        const e = mk('post', px, base + 1.6, pz, 0.22, 1.6, 0.22, wood, null, { tough: 7, flam: 1, mat: 'wood' });
        if (e) posts.push(e);
      }
      // gable roof along x, ridge at height H + rh
      const H = base + ROWS, rh = D * 0.42, half = D / 2 + 0.55;
      const ang = Math.atan2(rh, D / 2);
      const slabL = Math.hypot(half, rh * (half / (D / 2)));
      const segs = 3, segW = (W + 1.0) / segs;
      const roofs = [[], []];
      for (let sd = 0; sd < 2; sd++) {
        const sgn = sd ? 1 : -1;
        const tq = new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), sgn * ang);
        for (let i = 0; i < segs; i++) {
          const lx = -(W + 1.0) / 2 + segW * (i + 0.5);
          const lz = sgn * (half / 2), ly = H + rh - Math.tan(ang) * (half / 2) + 0.12;
          const e = mk('roof', lx, ly, lz, segW / 2 - 0.02, 0.12, slabL / 2, roofC, tq, { tough: 3.5, flam: 0.9, density: 500, mat: 'tile' });
          if (!e) { roofs[sd].push(null); continue; }
          // held up by the top row of its long wall under it + nearby posts
          const wall = walls[sd ? 1 : 0][ROWS - 1];
          const sup = wall.filter(b => b && Math.abs(this._localX(b, x, z, yaw) - lx) < segW * 0.75);
          if (i === 0) sup.push(...posts.filter((p, pi) => pi % 2 === 0));
          if (i === segs - 1) sup.push(...posts.filter((p, pi) => pi % 2 === 1));
          e.supportedBy = sup; for (const s of sup) s.supports.push(e);
          e.supportFrac = 0.34;
          roofs[sd].push(e);
        }
      }
      // gable ends: a block filling the triangle's lower half
      for (const [gx, wi] of [[-W / 2, 2], [W / 2, 3]]) {
        const e = mk('gable', gx, H + rh * 0.3, 0, T / 2, rh * 0.3, D * 0.33, plaster, null, { tough: 4, flam: 0.5 });
        if (!e) continue;
        const sup = walls[wi][ROWS - 1].filter(Boolean);
        e.supportedBy = sup; for (const s of sup) s.supports.push(e);
        e.supportFrac = 0.3;
      }
    }
    // Round stone watchtower from pre-fractured blocks (staggered courses),
    // crenellated top deck, and a pole with a waving flag that rides the pole.
    tower(ctx, x, z, R, lo, hi, doorYaw) {
      const P = this.phys, pools = this.pools, r = ctx.r;
      const N = 11, LV = 8 + ((r() * 3) | 0), TH = 0.75, base = hi + 0.02;
      const stones = PAL.tower.map(C);
      const segL = 2 * Math.PI * R / N;
      const blk = (kind, a, y, hx, hy, hz, rad, color, o = {}) => {
        const e = this._ent(ctx, kind);
        if (!e) return null;
        const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), a);
        P.createEntity(e, { pos: new V3(x + Math.sin(a) * rad, y, z + Math.cos(a) * rad), quat: q, shapes: [{ t: 'box', hx, hy, hz }], density: 1600 });
        P.addPart(e, pools.box, new THREE.Matrix4().makeScale(hx * 2, hy * 2, hz * 2), color);
        P.syncParts(e);
        e.tough = o.tough ?? 7; e.flammable = 0; e.size = Math.max(hx, hy, hz) * 2; e.mat = 'stone';
        return e;
      };
      // plinth
      const fh = base - lo + 0.4;
      const pl = this._ent(ctx, 'found');
      if (pl) {
        P.createEntity(pl, { pos: new V3(x, base - fh / 2, z), shapes: [{ t: 'cyl', hh: fh / 2, r: R + 0.5 }], density: 2000 });
        P.addPart(pl, pools.cyl, new THREE.Matrix4().makeScale(R + 0.5, fh, R + 0.5), C(PAL.stone[0]));
        P.syncParts(pl); pl.tough = 60; pl.flammable = 0; pl.mat = 'stone';
      }
      const rings = [];
      for (let lv = 0; lv < LV; lv++) {
        const ring = [];
        const off = (lv % 2) * 0.5;
        for (let i = 0; i < N; i++) {
          const a = (i + off) / N * Math.PI * 2;
          let da = a - doorYaw; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
          const door = lv < 2 && Math.abs(da) < 0.3;
          const win = (lv === 4 || lv === LV - 3) && Math.abs(Math.abs(da) - (lv === 4 ? 0 : Math.PI)) < 0.3;
          if (door || win) { ring.push(null); continue; }
          ring.push(blk('block', a, base + TH * (lv + 0.5), segL / 2 + 0.03, TH / 2 - 0.006, 0.36, R, stones[(r() * stones.length) | 0]));
        }
        rings.push(ring);
      }
      // supports: the two blocks below (staggered courses) and both neighbours
      for (let lv = 1; lv < LV; lv++) for (let i = 0; i < N; i++) {
        const e = rings[lv][i]; if (!e) continue;
        const below = lv % 2 ? [rings[lv - 1][i], rings[lv - 1][(i + 1) % N]] : [rings[lv - 1][(i + N - 1) % N], rings[lv - 1][i]];
        const sup = [...below, rings[lv][(i + N - 1) % N], rings[lv][(i + 1) % N]].filter(Boolean);
        e.supportedBy = sup; for (const s of sup) s.supports.push(e);
        e.needSupport = 1;
      }
      const topY = base + TH * LV;
      // deck + crenellations (merlons on every other slot)
      const deck = this._ent(ctx, 'deck');
      if (deck) {
        P.createEntity(deck, { pos: new V3(x, topY + 0.15, z), shapes: [{ t: 'cyl', hh: 0.15, r: R + 0.42 }], density: 900 });
        P.addPart(deck, pools.cyl, new THREE.Matrix4().makeScale(R + 0.42, 0.3, R + 0.42), stones[0]);
        P.syncParts(deck); deck.tough = 9; deck.flammable = 0; deck.mat = 'stone';
        const sup = rings[LV - 1].filter(Boolean);
        deck.supportedBy = sup; for (const s of sup) s.supports.push(deck); deck.supportFrac = 0.4;
      }
      const merlons = [];
      for (let i = 0; i < N; i += 1) {
        if (i % 2) continue;
        const a = i / N * Math.PI * 2;
        const m = blk('block', a, topY + 0.3 + 0.35, segL / 2 * 0.9, 0.35, 0.3, R + 0.15, stones[(r() * stones.length) | 0], { tough: 5 });
        if (m && deck) { m.supportedBy = [deck]; deck.supports.push(m); m.needSupport = 1; }
        merlons.push(m);
      }
      // flag pole + waving flag (the flag is a mesh that rides the pole's body)
      const pole = this._ent(ctx, 'pole');
      if (pole) {
        const ph = 3.4;
        P.createEntity(pole, { pos: new V3(x, topY + 0.3 + ph / 2, z), shapes: [{ t: 'cyl', hh: ph / 2, r: 0.07 }], density: 600 });
        P.addPart(pole, pools.cyl, new THREE.Matrix4().makeScale(0.07, ph, 0.07), C(PAL.wood[0]));
        P.addPart(pole, pools.blob, new THREE.Matrix4().compose(new V3(0, ph / 2 + 0.08, 0), new THREE.Quaternion(), new V3(0.13, 0.13, 0.13)), C(0xe0b43a));
        const flag = new THREE.Mesh(GAME.flagGeo || (GAME.flagGeo = new THREE.PlaneGeometry(1.7, 1.05, 12, 4).translate(0.85, 0, 0)), this.flagMat(C(pick(r, PAL.flag))));
        flag.position.set(0.07, ph / 2 - 0.6, 0);
        flag.castShadow = true;
        const grp = new THREE.Group(); grp.add(flag); grp.rotation.order = 'YXZ';
        this.scene.add(grp);
        pole.obj = grp;
        P.syncParts(pole);
        pole.tough = 3; pole.flammable = 0.8; pole.mat = 'wood';
        if (deck) { pole.supportedBy = [deck]; deck.supports.push(pole); pole.needSupport = 1; }
      }
    }
    flagMat(color) {
      const key = color.getHex();
      this._flags = this._flags || new Map();
      if (this._flags.has(key)) return this._flags.get(key);
      GAME.windTime = GAME.windTime || { value: 0 };
      const m = new THREE.MeshToonMaterial({ color, gradientMap: this.grad, side: THREE.DoubleSide });
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = GAME.windTime;
        sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
          vec3 transformed = vec3(position);
          float k = clamp(position.x / 1.7, 0.0, 1.0);
          transformed.z += sin(uTime * 7.0 - position.x * 3.2 + position.y) * 0.2 * k;
          transformed.y -= k * k * 0.12;`);
      };
      this._flags.set(key, m);
      return m;
    }

    _localX(e, x, z, yaw) {
      const t = e.body.translation();
      const dx = t.x - x, dz = t.z - z;
      return dx * Math.cos(yaw) - dz * Math.sin(yaw);
    }

    tree(ctx, x, y, z, kind, sz, c1, c2) {
      const P = this.phys, pools = this.pools;
      const e = this._ent(ctx, 'tree');
      if (!e) return null;
      const M = (px, py, pz, sx, sy, sz2) => new THREE.Matrix4().compose(new V3(px, py, pz), new THREE.Quaternion(), new V3(sx, sy, sz2));
      const bark = C(PAL.bark[(c1 * 3) | 0]);
      if (kind === 'pine') {
        const th = 1.4 + sz * 1.2, cr = 1.5 + sz * 0.9, ch = 4 + sz * 3;
        P.createEntity(e, { pos: new V3(x, y - 0.2, z), shapes: [
          { t: 'cyl', hh: th / 2, r: 0.28, off: [0, th / 2, 0], density: 500 },
          { t: 'cone', hh: ch / 2, r: cr, off: [0, th + ch / 2, 0], density: 60 },
        ] });
        P.addPart(e, pools.trunk, M(0, 0, 0, 0.6, th + 0.4, 0.6), bark);
        const leaf = C(PAL.pine[(c2 * 3) | 0]);
        P.addPart(e, pools.cone, M(0, th, 0, cr, ch * 0.62, cr), leaf);
        P.addPart(e, pools.cone, M(0, th + ch * 0.42, 0, cr * 0.72, ch * 0.58, cr * 0.72), leaf);
        e.height = th + ch;
      } else {
        const th = 1.8 + sz * 1.6, cr = 1.8 + sz * 1.2;
        P.createEntity(e, { pos: new V3(x, y - 0.2, z), shapes: [
          { t: 'cyl', hh: th / 2, r: 0.3, off: [0, th / 2, 0], density: 500 },
          { t: 'ball', r: cr, off: [0, th + cr * 0.6, 0], density: 40 },
        ] });
        P.addPart(e, pools.trunk, M(0, 0, 0, 0.7, th + cr * 0.4, 0.7), bark);
        const leaf = C(kind === 'blossom' ? PAL.blossom[(c2 * 2) | 0] : PAL.leaf[(c2 * 5) | 0]);
        P.addPart(e, pools.blob, M(0, th + cr * 0.55, 0, cr, cr * 0.85, cr), leaf);
        P.addPart(e, pools.blob, M(cr * 0.45, th + cr * 0.15, cr * 0.2, cr * 0.62, cr * 0.55, cr * 0.62), leaf.clone().multiplyScalar(0.9));
        P.addPart(e, pools.blob, M(-cr * 0.4, th + cr * 0.25, -cr * 0.25, cr * 0.58, cr * 0.5, cr * 0.58), leaf.clone().multiplyScalar(1.08));
        P.addPart(e, pools.blob, M(-cr * 0.2, th + cr * 0.95, cr * 0.25, cr * 0.6, cr * 0.5, cr * 0.6), leaf.clone().multiplyScalar(1.15));
        P.addPart(e, pools.blob, M(cr * 0.3, th + cr * 0.7, -cr * 0.35, cr * 0.55, cr * 0.5, cr * 0.55), leaf.clone().multiplyScalar(0.96));
        e.height = th + cr * 1.6;
      }
      P.syncParts(e);
      e.tough = 6.5; e.flammable = 1; e.mat = 'wood'; e.size = e.height;
      return e;
    }

    rock(ctx, x, y, z, s, c) {
      const P = this.phys;
      const e = this._ent(ctx, 'rock');
      if (!e) return null;
      P.createEntity(e, { pos: new V3(x, y + s * 0.45, z), shapes: [{ t: 'ball', r: s * 0.85, density: 2400 }] });
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(c * 3, c * 7, c * 5));
      P.addPart(e, this.pools.rock, new THREE.Matrix4().compose(new V3(), q, new V3(s, s * 0.8, s * 1.1)), C(PAL.rock[(c * 3) | 0]));
      P.syncParts(e);
      e.tough = 8 + s * 6; e.flammable = 0; e.mat = 'stone'; e.size = s * 2;
      return e;
    }
  }
  GAME.World = World;
  GAME.PAL = PAL;
})();
