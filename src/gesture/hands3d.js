// A welded hand surface. Landmark-driven palm and finger rings form the
// control cage, and a subdivision pass rounds the knuckles and finger webs.
(function () {
  const G = window.GESTURE;
  const V = THREE.Vector3;
  const color = hex => new THREE.Color(hex).convertSRGBToLinear();
  const AXIS = new V(0, 1, 0);

  class HandSkin {
    constructor(side) {
      this.points = [];
      const vertex = () => { this.points.push(new V()); return this.points.length - 1; };
      const faces = [];
      this.rows = Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => [vertex(), vertex()]));
      const [wrist, middle, knuckles] = this.rows;
      for (let i = 0; i < 4; i++) {
        for (let row = 0; row < 2; row++) {
          const [a, b] = [this.rows[row], this.rows[row + 1]];
          faces.push([a[i][0], a[i + 1][0], b[i + 1][0], b[i][0]]);
          faces.push([a[i][1], b[i][1], b[i + 1][1], a[i + 1][1]]);
        }
        faces.push([wrist[i][0], wrist[i][1], wrist[i + 1][1], wrist[i + 1][0]]);
      }
      faces.push([wrist[0][0], middle[0][0], middle[0][1], wrist[0][1]]);
      for (const [a, b] of [[wrist, middle], [middle, knuckles]]) {
        faces.push([a[4][0], a[4][1], b[4][1], b[4][0]]);
      }
      this.fingers = [];
      const finger = (socket, chain, width) => {
        const rings = [socket];
        for (let i = 0; i < 4; i++) {
          const a = rings[i], b = Array.from({ length: 4 }, vertex);
          for (let j = 0; j < 4; j++) faces.push([a[j], a[(j + 1) % 4], b[(j + 1) % 4], b[j]]);
          rings.push(b);
        }
        faces.push(rings[4].slice());
        this.fingers.push({ rings, chain, width });
      };
      for (let i = 0; i < 4; i++) {
        const start = 5 + 4 * i;
        finger([knuckles[i][0], knuckles[i + 1][0], knuckles[i + 1][1], knuckles[i][1]],
          [start, start + 1, start + 2, start + 3], [0.175, 0.18, 0.167, 0.14][i]);
      }
      finger([middle[0][0], knuckles[0][0], knuckles[0][1], middle[0][1]], [1, 2, 3, 4], 0.19);
      // Subdivide the indexed cage once per update, keeping all shared edges welded.
      const edges = new Map();
      this.adjacency = this.points.map(() => ({ faces: [], edges: [] }));
      const triangles = [];
      this.facePoints = faces.map(() => new V());
      this.faces = faces;
      const firstFace = this.points.length;
      faces.forEach((face, fi) => {
        const ids = face.map((a, i) => {
          const b = face[(i + 1) % face.length];
          const key = a < b ? a + ',' + b : b + ',' + a;
          if (!edges.has(key)) {
            const edge = { a, b, faces: [], point: new V(), id: firstFace + faces.length + edges.size };
            edges.set(key, edge);
            this.adjacency[a].edges.push(edge);
            this.adjacency[b].edges.push(edge);
          }
          const edge = edges.get(key);
          edge.faces.push(fi);
          this.adjacency[a].faces.push(fi);
          return edge.id;
        });
        face.forEach((a, i) => {
          const b = ids[i], c = firstFace + fi, d = ids[(i + face.length - 1) % face.length];
          if (side === 'R') triangles.push(a, b, c, a, c, d);
          else triangles.push(a, c, b, a, d, c);
        });
      });
      this.edges = [...edges.values()];
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setIndex(triangles);
      this.position = new THREE.BufferAttribute(new Float32Array((firstFace + faces.length + edges.size) * 3), 3);
      this.position.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('position', this.position);
      this.scratch = Array.from({ length: 13 }, () => new V());
    }

    update(p) {
      const [along, across, normal, left, right, point, tangent, x, z, ref, centre, avg, face] = this.scratch;
      along.subVectors(p[9], p[0]);
      const size = Math.max(0.045, along.length());
      along.normalize();
      across.subVectors(p[17], p[5]).normalize();
      normal.crossVectors(across, along).normalize();
      if (normal.lengthSq() < 0.5) return;
      left.copy(p[5]).addScaledVector(across, -0.11 * size);
      right.copy(p[17]).addScaledVector(across, 0.09 * size);
      for (let i = 0; i < 5; i++) {
        if (i === 0) point.copy(left);
        else if (i === 4) point.copy(right);
        else point.copy(p[1 + 4 * i]).lerp(p[5 + 4 * i], 0.5);
        const [w, m, k] = this.rows.map(row => row[i]);
        for (let j = 0; j < 2; j++) {
          const sign = j === 0 ? 1 : -1;
          this.points[w[j]].copy(p[0]).addScaledVector(along, -0.31 * size)
            .addScaledVector(across, (i - 2) * 0.13 * size).addScaledVector(normal, sign * size * 0.14);
          this.points[m[j]].copy(this.points[w[j]]).lerp(point, 0.57)
            .addScaledVector(across, i === 0 ? -size * 0.09 : 0).addScaledVector(normal, sign * size * 0.15);
          this.points[k[j]].copy(point).addScaledVector(normal, sign * size * 0.12);
        }
      }
      for (const { rings, chain, width } of this.fingers) {
        const start = rings[0];
        ref.subVectors(this.points[start[1]], this.points[start[0]]).normalize();
        for (let i = 0; i < 4; i++) {
          const a = p[chain[i]];
          tangent.subVectors(p[chain[Math.min(i + 1, 3)]], p[chain[Math.max(i - 1, 0)]]).normalize();
          x.copy(ref).addScaledVector(tangent, -ref.dot(tangent));
          if (x.lengthSq() < 0.04) x.crossVectors(tangent, normal);
          x.normalize();
          ref.copy(x);
          z.crossVectors(x, tangent).normalize();
          centre.copy(a);
          if (i === 0) centre.lerp(p[chain[1]], 0.28);
          if (i === 3) centre.addScaledVector(tangent, size * 0.035);
          const r = size * width * [1, 0.88, 0.76, 0.48][i];
          for (let j = 0; j < 4; j++) {
            this.points[rings[i + 1][j]].copy(centre).addScaledVector(x, (j === 1 || j === 2 ? 1 : -1) * r)
              .addScaledVector(z, (j < 2 ? 1 : -1) * r * 0.83);
          }
        }
      }
      // Catmull–Clark positions preserve the soft contour while the cage bends.
      const offset = this.points.length;
      this.faces.forEach((ids, i) => {
        face.set(0, 0, 0);
        for (const j of ids) face.add(this.points[j]);
        this.facePoints[i].copy(face).divideScalar(ids.length);
        this.position.setXYZ(offset + i, ...this.facePoints[i]);
      });
      for (const edge of this.edges) {
        edge.point.copy(this.points[edge.a]).add(this.points[edge.b]);
        for (const fi of edge.faces) edge.point.add(this.facePoints[fi]);
        edge.point.divideScalar(2 + edge.faces.length);
        this.position.setXYZ(edge.id, ...edge.point);
      }
      this.points.forEach((v, i) => {
        const { faces, edges } = this.adjacency[i];
        const n = edges.length;
        avg.set(0, 0, 0);
        for (const fi of faces) avg.add(this.facePoints[fi]);
        avg.divideScalar(n);
        for (const e of edges) avg.addScaledVector(this.points[e.a === i ? e.b : e.a], 1 / n);
        avg.addScaledVector(v, n - 2).divideScalar(n);
        this.position.setXYZ(i, ...avg);
      });
      this.position.needsUpdate = true;
      this.geometry.computeVertexNormals();
    }
  }

  class HandRig {
    constructor() {
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(60, 1, 0.02, 30);
      this.scene.add(this.camera, new THREE.HemisphereLight(0xffefe2, 0x9dabbc, 0.85));
      const key = new THREE.DirectionalLight(0xffefe2, 1.18);
      key.position.set(-0.4, 1, 0.6);
      this.camera.add(key, key.target);
      key.target.position.z = -1;
      this.hands = { L: this.build('L'), R: this.build('R') };
      this.tmp = new V();
    }

    build(side) {
      const skin = new HandSkin(side);
      const mesh = new THREE.Mesh(skin.geometry, new THREE.MeshStandardMaterial({
        color: color(0xd8a384), roughness: 0.72, side: THREE.DoubleSide,
      }));
      mesh.frustumCulled = false;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.023, 0.032, 20),
        new THREE.MeshStandardMaterial({ color: color(0xc0461a), roughness: 0.63 }));
      const group = new THREE.Group();
      group.add(mesh, band);
      group.visible = false;
      this.camera.add(group);
      return { skin, band, group, pos: new V(), pts: Array.from({ length: 21 }, () => new V()), has: false };
    }

    sync(mainCam) {
      const c = this.camera;
      c.fov = mainCam.fov;
      c.aspect = mainCam.aspect;
      c.updateProjectionMatrix();
      mainCam.matrixWorld.decompose(c.position, c.quaternion, this.tmp);
      c.updateMatrixWorld(true);
    }

    update(state, dt) {
      for (const side of ['L', 'R']) {
        const rig = this.hands[side];
        const h = state?.hands[side];
        rig.group.visible = rig.has = !!h?.wf;
        if (!rig.has) continue;
        const desired = this.tmp.fromArray(G.handLocalPos(h));
        const lowerEdge = desired.z * Math.tan(this.camera.fov * Math.PI / 360);
        desired.y = Math.max(lowerEdge * 0.72, desired.y * 0.82 + 0.035);
        if (!rig.wasVisible) rig.pos.copy(desired);
        else rig.pos.lerp(desired, Math.min(1, dt * 24));
        const centre = this.tmp.set(0, 0, 0);
        for (const i of [0, 5, 9, 13, 17]) {
          const [x, y, z] = h.wf[i];
          centre.x += x / 5; centre.y += y / 5; centre.z += z / 5;
        }
        for (let i = 0; i < 21; i++) rig.pts[i].fromArray(h.wf[i]).sub(centre).add(rig.pos);
        rig.skin.update(rig.pts);
        const axis = this.tmp.subVectors(rig.pts[9], rig.pts[0]).normalize();
        rig.band.position.copy(rig.pts[0]).addScaledVector(axis, -0.023);
        rig.band.quaternion.setFromUnitVectors(AXIS, axis);
      }
      for (const rig of Object.values(this.hands)) rig.wasVisible = rig.has;
    }

    render(renderer) {
      const clear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(this.scene, this.camera);
      renderer.autoClear = clear;
    }

    worldPoint(side, i, out = new V()) {
      const rig = this.hands[side];
      return rig.has ? out.copy(rig.pts[i]).applyMatrix4(this.camera.matrixWorld) : null;
    }

    worldDir(localDir, out = new V()) {
      return out.fromArray(localDir).applyQuaternion(this.camera.quaternion).normalize();
    }

    isShown(side) { return this.hands[side].has; }
  }

  G.HandRig = HandRig;
})();
