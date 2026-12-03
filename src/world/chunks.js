// Chunk streaming + procedural scenery. Each 48 m chunk owns its terrain mesh,
// trimesh collider and props (houses built from pre-fractured blocks, trees,
// boulders), all generated from hash(seed, cx, cz) — so a chunk you walk away
// from and come back to is the same place, minus whatever you destroyed.
(function () {
  const GAME = window.GAME = window.GAME || {};
  const V3 = THREE.Vector3;
  const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const PAL = {
    plaster: [0xf0e2c4, 0xe9d6b0, 0xf4ead6, 0xe6cfa6],
    stone: [0x9b9084, 0x8a8174, 0xa89c8c],
    wood: [0x7a4a2a, 0x6b3f24, 0x8a5733],
    roof: [0x2f8f83, 0xb4523a, 0x3a6fa8, 0x9c3b3b, 0x4f8a3c],
    leaf: [0x5cae46, 0x4e9e3e, 0x6dbb4e, 0x86c24a, 0x3f8f52],
    pine: [0x2f7a4e, 0x2a6e47, 0x3a8656],
    bark: [0x6b4a32, 0x5e3f2a, 0x7a573a],
    rock: [0x8e8a84, 0x7d7973, 0x9d978c],
    blossom: [0xf2a5c0, 0xf7c1d4],
  };
  const pick = (r, a) => a[(r() * a.length) | 0];

  function toonGrad() {
    const d = new Uint8Array([70, 140, 205, 255]);
    const t = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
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
        box: new GAME.InstPool(S, new THREE.BoxGeometry(1, 1, 1), toon({}), 7000),
        trunk: new GAME.InstPool(S, new THREE.CylinderGeometry(0.42, 0.5, 1, 7).translate(0, 0.5, 0), toon({}), 2600),
        blob: new GAME.InstPool(S, facet(new THREE.IcosahedronGeometry(1, 1)), toon({}), 5200),
        cone: new GAME.InstPool(S, facet(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0)), toon({}), 3000),
        rock: new GAME.InstPool(S, facet(new THREE.DodecahedronGeometry(1, 0)), toon({}), 1600),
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
          if (ctx.houses.some(h => Math.hypot(h.x - x, h.z - z) < h.rad + rad)) continue;
          const hs = [T.surface(x - W / 2, z - D / 2), T.surface(x + W / 2, z - D / 2), T.surface(x - W / 2, z + D / 2), T.surface(x + W / 2, z + D / 2), T.surface(x, z)];
          const lo = Math.min(...hs), hi = Math.max(...hs);
          if (lo < T.WATER + 0.7 || hi - lo > 1.6) continue;
          // face roughly toward the village centre / spawn with a little jitter
          const yaw = Math.round(r() * 4) * Math.PI / 2 + (r() - 0.5) * 0.3;
          ctx.houses.push({ x, z, rad });
          this.house(ctx, x, z, W, D, yaw, lo, hi);
        }
      }
      // trees: jittered grid, density from a forest field
      const step = 5.5;
      for (let gz = 0; gz < CH; gz += step) for (let gx = 0; gx < CH; gx += step) {
        const x = ox + gx + r() * step, z = oz + gz + r() * step;
        const f = T.n.n2(x / 95, z / 95) * 0.6 + T.n2.n2(x / 30, z / 30) * 0.4;
        const roll = r(), kind = r(), sz = r(), c1 = r(), c2 = r();
        if (f < -0.05 || roll > 0.25 + f * 0.9) continue;
        const h = T.surface(x, z);
        if (h < T.WATER + 0.6 || h > 30) continue;
        if (ctx.houses.some(hh => Math.hypot(hh.x - x, hh.z - z) < hh.rad + 0.5)) continue;
        if (Math.hypot(x - T.spawn.x, z - T.spawn.z) < 7) continue;
        const nrm = T.normalAt(x, z);
        if (nrm.y < 0.78) continue;
        this.tree(ctx, x, h, z, h > 13 || kind < 0.25 ? 'pine' : kind > 0.93 ? 'blossom' : 'round', sz, c1, c2);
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
            const color = row === 0 ? stone : (row === ROWS - 1 && r() < 0.5 ? wood : plaster);
            const e = mk('block', lx, base + 0.5 + row, lz, L / 2 - 0.012, 0.495, T / 2, color, s.rot ? yq90 : null,
              { tough: row === 0 ? 6 : 4.5, flam: row === 0 ? 0 : 0.5, mat: row === 0 ? 'stone' : 'plaster' });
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
        const th = 2.2 + sz * 1.8, cr = 1.5 + sz * 1.0;
        P.createEntity(e, { pos: new V3(x, y - 0.2, z), shapes: [
          { t: 'cyl', hh: th / 2, r: 0.3, off: [0, th / 2, 0], density: 500 },
          { t: 'ball', r: cr, off: [0, th + cr * 0.6, 0], density: 40 },
        ] });
        P.addPart(e, pools.trunk, M(0, 0, 0, 0.7, th + cr * 0.4, 0.7), bark);
        const leaf = C(kind === 'blossom' ? PAL.blossom[(c2 * 2) | 0] : PAL.leaf[(c2 * 5) | 0]);
        P.addPart(e, pools.blob, M(0, th + cr * 0.55, 0, cr, cr * 0.85, cr), leaf);
        P.addPart(e, pools.blob, M(cr * 0.45, th + cr * 0.15, cr * 0.2, cr * 0.62, cr * 0.55, cr * 0.62), leaf.clone().multiplyScalar(0.9));
        P.addPart(e, pools.blob, M(-cr * 0.4, th + cr * 0.25, -cr * 0.25, cr * 0.58, cr * 0.5, cr * 0.58), leaf.clone().multiplyScalar(1.08));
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
