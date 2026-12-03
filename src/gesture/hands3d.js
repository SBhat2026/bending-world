// First-person 3D hands that mirror the player's real hands.
// Rendered as an overlay pass (own scene, own near plane, depth cleared) so they
// never clip into a wall the camera is pressed against, then the world-space
// helpers let the game shoot webs / spells from where the hand appears.
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  const HB = G.HAND.BONES;
  const PALM = [0, 1, 5, 9, 13, 17];
  const TIPS = new Set([4, 8, 12, 16, 20]);

  const STYLES = {
    spidey: { glove: 0xc8161d, palm: 0xb3141a, joint: 0x1a1a24, band: 0x9aa3ad, rough: 0.55, metal: 0.05 },
    bender: { glove: 0xd9a27a, palm: 0xcf9670, joint: 0xc48a63, band: 0x2f5d8a, rough: 0.7, metal: 0 },
    wizard: { glove: 0x2b2238, palm: 0x241c30, joint: 0x3a2f4d, band: 0xc9a24a, rough: 0.6, metal: 0.1, tipGlow: 0x8fd3ff },
  };

  class HandRig {
    constructor(style = 'spidey', opts = {}) {
      this.style = STYLES[style] || STYLES.spidey;
      this.scale = opts.scale || 1.0;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(60, 1, 0.02, 30);
      this.scene.add(this.camera);
      // lights ride the camera so the hands read the same whatever you face
      this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3028, 0.9));
      const key = new THREE.DirectionalLight(0xffffff, 1.1);
      key.position.set(0.4, 1, 0.6);
      this.camera.add(key);
      const rim = new THREE.DirectionalLight(0x9fb8ff, 0.5);
      rim.position.set(-0.5, 0.2, -1);
      this.camera.add(rim);
      this.hands = { L: this._build('L'), R: this._build('R') };
      this.camera.add(this.hands.L.group, this.hands.R.group);
      this._v = new THREE.Vector3(); this._q = new THREE.Quaternion();
      this._up = new THREE.Vector3(0, 1, 0);
      this.visible = true;
    }

    setEnvironment(env) { this.scene.environment = env; }

    _build(side) {
      const S = this.style;
      // hex colours are authored in sRGB; materials want linear
      const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
      const group = new THREE.Group();
      const gloveM = new THREE.MeshStandardMaterial({ color: C(S.glove), roughness: S.rough, metalness: S.metal });
      const jointM = new THREE.MeshStandardMaterial({ color: C(S.joint), roughness: S.rough, metalness: S.metal });
      const tipM = S.tipGlow
        ? new THREE.MeshStandardMaterial({ color: C(S.tipGlow), emissive: C(S.tipGlow), emissiveIntensity: 1.4 })
        : gloveM;
      const sph = new THREE.SphereGeometry(1, 14, 10);
      const cyl = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
      const joints = [], bones = [];
      for (let i = 0; i < 21; i++) {
        const m = new THREE.Mesh(sph, TIPS.has(i) ? tipM : (i === 0 ? gloveM : jointM));
        const r = 1.2 * (i === 0 ? 0.016 : TIPS.has(i) ? 0.0088 : ([1, 5, 9, 13, 17].includes(i) ? 0.0115 : 0.0098));
        m.scale.setScalar(r * this.scale);
        m.userData.r = r;
        group.add(m); joints.push(m);
      }
      for (const [a, b] of HB) {
        const m = new THREE.Mesh(cyl, gloveM);
        const palmBone = (a === 0 || [5, 9, 13].includes(a) && [9, 13, 17].includes(b));
        m.userData.r = 1.2 * (palmBone ? 0.012 : 0.0094) * this.scale;
        group.add(m); bones.push({ m, a, b });
      }
      // palm: a fan of triangles over wrist + knuckles, both faces
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PALM.length * 3), 3));
      pg.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
      const palm = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({
        color: C(S.palm), roughness: S.rough, metalness: S.metal, side: THREE.DoubleSide }));
      group.add(palm);
      // wrist band / web-shooter / bracer
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.022, 18),
        new THREE.MeshStandardMaterial({ color: C(S.band), roughness: 0.35, metalness: 0.6 }));
      group.add(band);
      group.visible = false;
      return { side, group, joints, bones, palm, band, pos: new THREE.Vector3(), lost: 9,
               pts: Array.from({ length: 21 }, () => new THREE.Vector3()), has: false };
    }

    // Copy the game camera so the overlay lines up with the world exactly.
    sync(mainCam) {
      const c = this.camera;
      c.fov = mainCam.fov; c.aspect = mainCam.aspect;
      c.updateProjectionMatrix();
      mainCam.updateMatrixWorld();
      mainCam.matrixWorld.decompose(c.position, c.quaternion, this._v);
      c.updateMatrixWorld(true);
    }

    update(state, dt) {
      for (const side of ['L', 'R']) {
        const H = this.hands[side];
        const h = state && state.hands ? state.hands[side] : null;
        if (!h || !h.wf) {
          H.lost += dt;
          if (H.lost > 0.25) { H.group.visible = false; H.has = false; }
          continue;
        }
        H.lost = 0;
        const lp = G.handLocalPos(h);
        const target = this._v.set(lp[0], lp[1], lp[2]);
        if (!H.has) H.pos.copy(target);
        else H.pos.lerp(target, Math.min(1, dt * 22));
        H.has = true;
        H.group.visible = this.visible;
        // centre the metric hand on the palm so it sits where the image says
        const wf = h.wf;
        let cx = 0, cy = 0, cz = 0;
        for (const i of [0, 5, 9, 13, 17]) { cx += wf[i][0]; cy += wf[i][1]; cz += wf[i][2]; }
        cx /= 5; cy /= 5; cz /= 5;
        const s = this.scale;
        for (let i = 0; i < 21; i++) {
          H.pts[i].set(H.pos.x + (wf[i][0] - cx) * s, H.pos.y + (wf[i][1] - cy) * s, H.pos.z + (wf[i][2] - cz) * s);
          H.joints[i].position.copy(H.pts[i]);
        }
        for (const b of H.bones) {
          const pa = H.pts[b.a], pb = H.pts[b.b];
          const d = this._v.subVectors(pb, pa);
          const L = d.length() || 1e-4;
          b.m.position.copy(pa).addScaledVector(d, 0.5);
          b.m.scale.set(b.m.userData.r, L, b.m.userData.r);
          b.m.quaternion.setFromUnitVectors(this._up, d.multiplyScalar(1 / L));
        }
        const pa = H.palm.geometry.attributes.position;
        PALM.forEach((idx, k) => pa.setXYZ(k, H.pts[idx].x, H.pts[idx].y, H.pts[idx].z));
        pa.needsUpdate = true;
        H.palm.geometry.computeVertexNormals();
        H.palm.geometry.computeBoundingSphere();
        // band sits just behind the wrist, along the forearm
        const fwd = this._v.subVectors(H.pts[9], H.pts[0]).normalize();
        H.band.position.copy(H.pts[0]).addScaledVector(fwd, -0.025 * s);
        H.band.quaternion.setFromUnitVectors(this._up, fwd);
        H.band.scale.setScalar(s);
      }
    }

    render(renderer) {
      const ac = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(this.scene, this.camera);
      renderer.autoClear = ac;
    }

    // where a landmark of the on-screen hand is, in world space
    worldPoint(side, idx, out) {
      const H = this.hands[side];
      if (!H.has) return null;
      out = out || new THREE.Vector3();
      return out.copy(H.pts[idx]).applyMatrix4(this.camera.matrixWorld);
    }
    // a camera-local direction (e.g. the index finger) turned into world space
    worldDir(localDir, out) {
      out = out || new THREE.Vector3();
      return out.set(localDir[0], localDir[1], localDir[2]).applyQuaternion(this.camera.quaternion).normalize();
    }
    isShown(side) { return this.hands[side].has; }
  }
  G.HandRig = HandRig;
  G.HAND_STYLES = STYLES;
})();
