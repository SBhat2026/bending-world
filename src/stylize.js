// Animated art style: every lit material in the scene (city, landmarks,
// traffic, crowds, the hero's suit) is swapped for a cel-shaded toon twin with
// a 4-step light ramp. Ink outlines and halftone come from postfx.js.
//
// Game code keeps talking to the ORIGINAL materials (window glow, suit swaps,
// camo fades…). sync() mirrors any change it sees on an original onto its
// twin, and leaves alone what someone wrote to the twin directly.
(function () {
  function gradientMap() {
    const d = new Uint8Array([46, 108, 168, 220]);
    const t = new THREE.DataTexture(d, d.length, 1, THREE.RedFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  class Stylizer {
    constructor() {
      this.twin = new Map();
      this.pairs = [];
      this.grad = gradientMap();
    }

    _swap(m) {
      if (!m || m.isMeshToonMaterial) return m;
      if (!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return m;
      let t = this.twin.get(m);
      if (t) return t;
      t = new THREE.MeshToonMaterial({
        color: m.color.clone(), map: m.map, gradientMap: this.grad,
        emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0),
        emissiveMap: m.emissiveMap || null,
        emissiveIntensity: m.emissiveIntensity !== undefined ? m.emissiveIntensity : 1,
        vertexColors: m.vertexColors, side: m.side, transparent: m.transparent,
        opacity: m.opacity, alphaTest: m.alphaTest, alphaMap: m.alphaMap || null,
        depthWrite: m.depthWrite, depthTest: m.depthTest, fog: m.fog,
        bumpMap: m.bumpMap || null, bumpScale: (m.bumpScale || 1) * 0.5,
        polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor,
        polygonOffsetUnits: m.polygonOffsetUnits, flatShading: m.flatShading,
      });
      // brighten a touch: toon has no specular, so metallic suits read dull
      if (m.metalness > 0.5) t.color.multiplyScalar(1.25);
      if (m.userData.streetAO) {
        t.onBeforeCompile = m.onBeforeCompile;
        t.customProgramCacheKey = m.customProgramCacheKey;
      }
      t.visible = m.visible;
      this.twin.set(m, t);
      this.pairs.push({ m, t, snap: this._snap(m) });
      return t;
    }
    _snap(m) {
      return { c: m.color.getHex(), e: m.emissive ? m.emissive.getHex() : 0, ei: m.emissiveIntensity,
               o: m.opacity, tr: m.transparent, v: m.visible, map: m.map };
    }

    // swap every mesh under root (cheap: materials are cached, so a repeat
    // pass only touches meshes that got a new material since)
    apply(root) {
      root.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        if (Array.isArray(o.material)) o.material = o.material.map(m => this._swap(m));
        else if (!o.material.isMeshToonMaterial) o.material = this._swap(o.material);
      });
    }
    // remap a list (e.g. city.wallMats) so code iterating it hits the twins
    sync() {
      for (const p of this.pairs) {
        const m = p.m, t = p.t, s = p.snap;
        const c = m.color.getHex();
        if (c !== s.c) { t.color.setHex(c); s.c = c; }
        if (m.emissive) { const e = m.emissive.getHex(); if (e !== s.e) { t.emissive.setHex(e); s.e = e; } }
        if (m.emissiveIntensity !== s.ei) { t.emissiveIntensity = m.emissiveIntensity; s.ei = m.emissiveIntensity; }
        if (m.opacity !== s.o) { t.opacity = m.opacity; s.o = m.opacity; }
        if (m.transparent !== s.tr) { t.transparent = m.transparent; s.tr = m.transparent; t.needsUpdate = true; }
        if (m.visible !== s.v) { t.visible = m.visible; s.v = m.visible; }
        if (m.map !== s.map) { t.map = m.map; s.map = m.map; t.needsUpdate = true; }
      }
    }
  }
  GAME.Stylizer = Stylizer;
})();
