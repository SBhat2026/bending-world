// Bending World — bootstrap + main loop.
// Order per frame: stream chunks → player → moves (events, holds, ambient) →
// combat (projectiles, zones, burning) → enemies → physics → FX → render.
(function () {
  const G = window.GESTURE, GAME = window.GAME;
  const V3 = THREE.Vector3;
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const params = new URLSearchParams(location.search);

  // elements still to come: shown in the ring as locked
  for (const [id, name, color] of [['earth', 'Earth', '#b08a52']])
    GAME.Elements.register({ id, name, color, unlocked: false, moves: [] });

  async function boot(R) {
    const seed = params.has('seed') ? (+params.get('seed') >>> 0) : (Math.random() * 1e9) >>> 0;
    // ---------- renderer / scene ----------
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    const basePR = Math.min(devicePixelRatio, 1.25);
    renderer.setPixelRatio(basePR);
    renderer.setSize(innerWidth, innerHeight);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.8;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    $('stage').appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 420);
    camera.rotation.order = 'YXZ';
    scene.add(camera);
    // storybook look: no ink lines, soft glow, airy grade
    const post = new GAME.PostFX(renderer, 'paint');

    // painted sky + fog
    const SKY = { top: 0x4f8fe0, mid: 0x93c5f0, bot: 0xe2eef0, fog: 0xc4dcea };
    const skyU = { top: { value: C(SKY.top) }, mid: { value: C(SKY.mid) }, bot: { value: C(SKY.bot) } };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(380, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;
        void main(){ float y = normalize(vP).y;
          vec3 c = mix(bot, mid, smoothstep(-0.02, 0.24, y)); c = mix(c, top, smoothstep(0.24, 0.85, y));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <encodings_fragment>
        }`,
    }));
    sky.renderOrder = -1;
    scene.add(sky);
    scene.fog = new THREE.Fog(C(SKY.fog), 48, 150);
    // toon clouds
    const clouds = new THREE.Group();
    // big soft cumulus: sunlit tops, cool lavender undersides
    const cloudMat = new THREE.MeshLambertMaterial({ color: C(0xffffff), fog: false, emissive: C(0xb4bfd8), emissiveIntensity: 0.62 });
    const cloudGeo = new THREE.IcosahedronGeometry(1, 3);
    const crng = GAME.rng(seed ^ 77);
    for (let i = 0; i < 18; i++) {
      const cg = new THREE.Group();
      const nb = 5 + ((crng() * 4) | 0), span = 7 + crng() * 4;
      for (let j = 0; j < nb; j++) {
        const b = new THREE.Mesh(cloudGeo, cloudMat);
        const u = j / (nb - 1) - 0.5, big = 1 - Math.abs(u) * 1.2;
        b.position.set(u * span * nb * 0.75 + crng() * 4, big * 6 + crng() * 3, crng() * 8 - 4);
        const sc = 8 + big * 9 + crng() * 4;
        b.scale.set(sc * 1.15, sc * (0.65 + crng() * 0.2), sc);
        cg.add(b);
      }
      const a = crng() * 6.28, d = 230 + crng() * 90;
      cg.position.set(Math.cos(a) * d, 55 + crng() * 55, Math.sin(a) * d);
      cg.lookAt(0, cg.position.y, 0);
      clouds.add(cg);
    }
    scene.add(clouds);
    // distant rolling hills: three hazy ridge rings past the fog line, nearer ones
    // greener and darker, far ones melting into the sky (storybook depth)
    const hills = new THREE.Group();
    const hrng = GAME.rng(seed ^ 1313);
    [[205, 0x5f9a63, 0.3, 34], [255, 0x78a7a4, 0.5, 48], [310, 0x93b6d2, 0.7, 64]].forEach(([R, col, haze, amp], ri) => {
      const N = 180, pos = [], up = [], idx = [];
      const ph = [0, 1, 2, 3].map(() => hrng() * 6.28), fr = [2 + ri, 5 + ri * 2, 9 + ri, 15];
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        let h = 0.45 + 0.3 * Math.sin(a * fr[0] + ph[0]) + 0.17 * Math.sin(a * fr[1] + ph[1]) + 0.08 * Math.sin(a * fr[2] + ph[2]) + 0.04 * Math.sin(a * fr[3] + ph[3]);
        h = Math.max(0.12, h) * amp;
        pos.push(Math.cos(a) * R, -25, Math.sin(a) * R, Math.cos(a) * R, h, Math.sin(a) * R);
        up.push(0, 1);
        if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1));
      geo.setIndex(idx);
      const mat = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, depthWrite: true, fog: false,
        uniforms: { uCol: { value: C(col) }, uFog: { value: C(SKY.fog) }, uHaze: { value: haze } },
        vertexShader: 'attribute float aUp; varying float vUp; varying float vY; void main(){ vUp = aUp; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform vec3 uCol; uniform vec3 uFog; uniform float uHaze; varying float vUp; varying float vY;
          void main(){
            // sunlit ridge tops, hazier toward the valley floor
            vec3 c = mix(uFog, uCol * (0.92 + 0.18 * vUp), (1.0 - uHaze) + uHaze * 0.55 * smoothstep(-5.0, 40.0, vY));
            gl_FragColor = vec4(c, 1.0);
            #include <tonemapping_fragment>
            #include <encodings_fragment>
          }`,
      });
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = -1 + ri * 0.01; m.frustumCulled = false;
      hills.add(m);
    });
    scene.add(hills);

    const hemi = new THREE.HemisphereLight(C(0xd8ebff), C(0x7f9a5a), 0.8);
    const sun = new THREE.DirectionalLight(C(0xfff0d4), 1.85);
    const SUN_DIR = new V3(-0.45, 0.8, 0.35).normalize();
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 1, far: 160 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
    scene.add(hemi, sun, sun.target);

    // World-space ripples keep the pond and river reflections in place as chunks stream.
    const water = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: true,
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
          uTime: { value: 0 }, uSun: { value: SUN_DIR }, uDeep: { value: C(0x377f91) },
          uSky: { value: C(0xb2d9ef) }, uLight: { value: C(0xffedbf) },
        }]),
        vertexShader: `
          varying vec3 vWorld;
          #include <fog_pars_vertex>
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            vec4 mvPosition = viewMatrix * world;
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
          }`,
        fragmentShader: `
          varying vec3 vWorld;
          uniform float uTime;
          uniform vec3 uSun, uDeep, uSky, uLight;
          #include <fog_pars_fragment>
          void main() {
            vec2 p = vWorld.xz;
            float a = sin(p.x * 1.9 + p.y * 1.4 + uTime * 2.0);
            float b = sin(p.x * 2.4 - p.y * 3.1 - uTime * 1.35);
            float c = sin(p.y * 5.7 + a - uTime * 2.1);
            vec3 n = normalize(vec3(a * .055 + b * .04, 1.0, b * .055 + c * .03));
            vec3 viewDir = normalize(cameraPosition - vWorld);
            float facing = clamp(dot(n, viewDir), 0.0, 1.0);
            float fresnel = pow(1.0 - facing, 2.8);
            float sun = pow(max(0.0, dot(reflect(-uSun, n), viewDir)), 72.0);
            vec3 tint = mix(uDeep * (.94 + a * .06 + b * .04), uSky, .15 + .78 * fresnel);
            gl_FragColor = vec4(tint + uLight * sun * 1.25, .72 + .25 * fresnel);
            #include <tonemapping_fragment>
            #include <encodings_fragment>
            #include <fog_fragment>
          }`,
      }));
    water.renderOrder = 1;
    scene.add(water);

    // ---------- game objects ----------
    const g = GAME.game = {
      seed, scene, camera, renderer, time: 0, extraEnts: [],
    };
    g.terrain = new GAME.Terrain(seed);
    g.phys = new GAME.Physics(R, scene);
    g.world = new GAME.World(g);
    g.fx = new GAME.FX(scene, camera);
    g.combat = new GAME.Combat(g);
    g.enemies = g.folk = new GAME.Townsfolk(g);
    g.grass = GAME.grass = new GAME.Grass(scene, g.terrain, g.world);
    const spawn = new V3(g.terrain.spawn.x, g.terrain.surface(g.terrain.spawn.x, g.terrain.spawn.z) + 0.1, g.terrain.spawn.z);
    // build the 3×3 around the spawn before the player exists, so it lands on ground
    for (let i = 0; i < 9; i++) g.world.update(spawn, 1);
    g.player = new GAME.Player(g, spawn);
    g.engine = new G.Engine();
    g.engine.keyboardMode = true;
    g.moves = new GAME.MoveSystem(g.engine);
    g.moves.rightOnly = true;
    g.moves.noRing = true;
    g.moves.setElement('fire');
    const applySens = () => { g.moves.sens = g.engine.calib.gestures?.rightOnly ? g.engine.calib.gestures.sens : {}; };
    applySens();
    g.ui = new GAME.UI(g);
    g.ui.buildMoves(g.moves.element);
    g.hud = new G.GestureHUD({ visible: false });
    g.rig = new G.HandRig('bender');
    // fire-bender bracers
    for (const s of ['L', 'R']) g.rig.hands[s].band.material.color.copy(C(0xc0461a));
    // bracers + shield take the element's colour
    const tintFor = (id) => id === 'water' ? [0x187eae, 0x2daee3, 0xa2efff] : id === 'air' ? [0x6fa8c8, 0xbfe8ff, 0xffffff] : [0xc0461a, 0xff8a2a, 0xffc04a];
    g.toast = (t) => g.ui.toast(t);
    g.popup = (t, col) => g.hud.popup(t, col || '#ffb347');

    // ---------- shield (camera-mounted) ----------
    const shieldMesh = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 28), new THREE.MeshBasicMaterial({ color: C(0xff8a2a).multiplyScalar(1.4), transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.05, 6, 40), new THREE.MeshBasicMaterial({ color: C(0xffc04a).multiplyScalar(3), toneMapped: false, transparent: true }));
    shieldMesh.add(disc, rim); shieldMesh.visible = false;
    camera.add(shieldMesh);
    g.shield = {
      active: false, side: 'R', k: 0, hitT: 0,
      on(side, el) {
        this.active = true; this.side = side;
        const [, d, r] = tintFor(el || g.moves.element.id);
        disc.material.color.copy(C(d)).multiplyScalar(1.4); rim.material.color.copy(C(r)).multiplyScalar(el === 'air' ? 2 : 3);
      },
      off() { this.active = false; },
      hit() { this.hitT = 0.3; },
      blocks(p) {
        if (!this.active) return false;
        const to = p.clone().sub(camera.position); const d = to.length();
        return d < 2.6 && to.normalize().dot(camera.getWorldDirection(new V3())) > 0.35;
      },
    };

    // ---------- aiming: 3D hand ray (camera on) / centre reticle (keyboard) ----------
    // The right hand's shoulder→wrist→palm ray picks the point; A.dir then runs
    // from the eye to that point so camera-origin moves land on it too.
    g.aim = { x: 0.5, y: 0.5, dir: new V3(0, 0, -1), point: new V3(), entity: null, enemy: null, state: 'centre' };
    const handRay = new GAME.HandRay();
    g.handRay = handRay;
    const _ndc = new V3(), _ro = new V3(), _rd = new V3(), _proj = new V3();
    const aimHist = [];
    function updateAim(dt) {
      const A = g.aim;
      A.enemy = null; A.entity = null; A.normal = null;
      if (g.active && !GAME.trainer) {
        const h = g.engine.state ? g.engine.state.hands.R : null;
        const r = handRay.update(h, dt || 1 / 60, g.engine.fps);
        camera.updateMatrixWorld();
        _ro.fromArray(r.origin).applyMatrix4(camera.matrixWorld);
        _rd.fromArray(r.dir).applyQuaternion(camera.quaternion).normalize();
        A.state = r.state;
      } else {
        _ndc.set(0, 0, 0.5).unproject(camera);
        _ro.copy(camera.position); _rd.copy(_ndc).sub(camera.position).normalize();
        A.state = 'centre';
      }
      const hit = g.phys.ray(_ro, _rd, 90, g.player.collider);
      if (hit) { A.point.copy(hit.point); A.entity = hit.entity && !hit.entity.ground ? hit.entity : null; A.normal = hit.normal; }
      else A.point.copy(_ro).addScaledVector(_rd, 90);
      A.dir.copy(A.point).sub(camera.position).normalize();
      _proj.copy(A.point).project(camera);
      A.x = Math.max(0.02, Math.min(0.98, _proj.x * 0.5 + 0.5));
      A.y = Math.max(0.02, Math.min(0.98, 0.5 - _proj.y * 0.5));
      // history for freezing the aim at gesture onset
      const now = g.time;
      aimHist.push({ t: now, x: A.x, y: A.y, dir: A.dir.clone(), point: A.point.clone(), entity: A.entity, normal: A.normal });
      while (aimHist.length && now - aimHist[0].t > 0.5) aimHist.shift();
    }
    // the aim as it was ~150 ms ago: a punch or flick drags the hand (and the
    // ray) while it's being recognised, so casts use where you were aiming
    // when the motion started
    const FREEZE_S = 0.15;
    function onsetAim() {
      const now = g.time;
      for (let i = aimHist.length - 1; i >= 0; i--) if (now - aimHist[i].t >= FREEZE_S) return aimHist[i];
      return aimHist[0] || null;
    }
    g.updateAim = updateAim;
    g.handPos = (side) => {
      const p = side && g.rig.isShown(side) ? g.rig.worldPoint(side, 9) : null;
      if (p) return p;
      return new V3(side === 'L' ? -0.28 : side === 'R' ? 0.28 : 0, -0.28, -0.6).applyMatrix4(camera.matrixWorld);
    };
    // from the hand toward the aimed point (both hands converge where you look)
    g.aimDir = (side) => {
      if (!side) return g.aim.dir.clone();
      const from = g.handPos(side);
      const d = g.aim.point.clone().sub(from);
      return d.lengthSq() > 4 ? d.normalize() : g.aim.dir.clone();
    };
    g.aimPoint = (side, max = 40) => {
      const A = g.aim;
      if (A.enemy) return { point: A.enemy.pos.clone(), enemy: A.enemy };
      const d = A.point.distanceTo(camera.position);
      if (d <= max) return { point: A.point.clone(), entity: A.entity, normal: A.normal };
      const p = camera.position.clone().addScaledVector(A.dir, max);
      p.y = g.terrain.surface(p.x, p.z);
      return { point: p };
    };
    g.castById = (id) => {
      const m = g.moves.element.moves.find(x => x.id === id);
      if (!m) return;
      const side = 'R';
      g.moves.force(id, side, m.keep ? { holdFor: m.g === 'raise' ? 1.6 : 2.5, thrown: true } : {});
    };

    // ---------- gesture → moves ----------
    g.engine.on('frame', (state) => {
      if (!g.active || GAME.trainer || $('intro').style.display !== 'none') return;
      g.moves.modifier = !!g.player.keys.KeyF;
      g.moves.update(state, state.dt);
    });
    g.moves.onSwitch = (id, ok) => {
      if (ok) { for (const s of ['L', 'R']) g.rig.hands[s].band.material.color.copy(C(tintFor(id)[0])); g.ui.buildMoves(GAME.Elements.byId[id]); g.popup(GAME.Elements.byId[id].name.toUpperCase(), GAME.Elements.byId[id].color); }
      else g.toast(`${GAME.Elements.byId[id].name} bending comes later — staying with ${g.moves.element.name}`);
    };

    // ---------- input fallbacks ----------
    const P = g.player;
    addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      P.keys[e.code] = true;
      if (!GAME.trainer && $('intro').style.display === 'none' &&
          (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
      if (e.code === 'KeyH' && !e.repeat) g.hud.setVisible(!g.hud.visible);
      if (e.code === 'KeyM' && !e.repeat) $('moves').classList.toggle('min');
      if (e.code === 'KeyC' && !e.repeat && !GAME.trainer) {
        const elements = GAME.Elements.list.filter(el => el.unlocked !== false);
        const next = elements[(elements.indexOf(g.moves.element) + 1) % elements.length];
        g.moves.setElement(next.id);
        g.moves.onSwitch(next.id, true);
      }
      const dm = /^Digit(\d)$/.exec(e.code);
      if (dm && !e.repeat && !GAME.trainer) {
        const n = (+dm[1] + 9) % 10 + (e.shiftKey ? 10 : 0);
        const m = g.moves.element.moves.find(x => x.g === GAME.GESTURE_ORDER[n]);
        if (m) g.castById(m.id);
      }
    });
    addEventListener('keyup', (e) => { P.keys[e.code] = false; });
    addEventListener('blur', () => { P.keys = {}; drag = null; });
    let drag = null;
    renderer.domElement.addEventListener('mousedown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
    addEventListener('mouseup', () => { drag = null; });
    addEventListener('mousemove', (e) => { if (!drag) return; P.mouse.dx += e.clientX - drag.x; P.mouse.dy += e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; });
    addEventListener('resize', () => {
      camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
      g.fx.resize(innerHeight * renderer.getPixelRatio(), camera.fov);
    });
    g.fx.resize(innerHeight * renderer.getPixelRatio(), camera.fov);

    // ---------- quality: watch frame time, shed load ----------
    const Q = { level: 2, avg: 16, t: 0 };
    function quality(dt) {
      Q.avg += (dt * 1000 - Q.avg) * 0.03;
      Q.t += dt;
      if (Q.t < 3) return;
      Q.t = 0;
      if (Q.avg > 26 && Q.level > 0) Q.level--;
      else if (Q.avg < 15 && Q.level < 2) Q.level++;
      else return;
      renderer.setPixelRatio(Q.level === 2 ? basePR : Q.level === 1 ? Math.min(basePR, 1) : 0.8);
      renderer.setSize(innerWidth, innerHeight);
      g.fx.resize(innerHeight * renderer.getPixelRatio(), camera.fov);
      sun.castShadow = Q.level > 0;
      g.phys.maxAwake = Q.level === 2 ? 150 : Q.level === 1 ? 110 : 70;
    }

    // manual frame step for tests (the preview pane throttles rAF when hidden)
    g.debugStep = (dt) => step(dt || 1 / 30);

    // ---------- the frame ----------
    const _sun = new V3();
    let statT = 0, fpsN = 0, fps = 0, fpsT = 0;
    function step(dt) {
      g.time += dt;
      const t0 = performance.now();
      g.world.update(P.pos, 1);
      g.grass.update(dt, P.pos);
      if (!GAME.trainer && $('intro').style.display === 'none') P.update(dt);
      P.applyCamera(camera, g.fx.shake);
      updateAim(dt);
      g.rig.sync(camera);
      g.rig.update(g.active ? { hands: { R: g.engine.state?.hands.R } } : null, dt);
      // moves (cast with the aim frozen at gesture onset, then restore it)
      const evs = g.moves.drain();
      const A = g.aim, live = evs.length && g.active ? onsetAim() : null;
      const keep = live ? { x: A.x, y: A.y, dir: A.dir.clone(), point: A.point.clone(), entity: A.entity, normal: A.normal } : null;
      if (live) { A.x = live.x; A.y = live.y; A.dir.copy(live.dir); A.point.copy(live.point); A.entity = live.entity; A.normal = live.normal; }
      for (const ev of evs) {
        try {
          if (ev.hold) { if (ev.move.start) ev.move.start(g, ev); }
          else if (ev.move.cast) ev.move.cast(g, ev);
        } catch (err) { console.error('[move]', ev.id, err); }
        if (ev.side) g.lastSide = ev.side;
        g.folk.alarm(P.pos, ev.move.heavy ? 26 : 16);
        g.ui.flash(ev.id);
        if (!['jab'].includes(ev.id)) g.popup(ev.move.name.toUpperCase());
        if (G.telemetryEvent) G.telemetryEvent('move', { id: ev.id, side: ev.side || 'both', forced: !!ev.forced });
      }
      if (keep) { A.x = keep.x; A.y = keep.y; A.dir.copy(keep.dir); A.point.copy(keep.point); A.entity = keep.entity; A.normal = keep.normal; }
      g.moves.tickHolds(g, dt);
      if (g.moves.element.ambient) g.moves.element.ambient(g, g.moves, dt);
      g.combat.update(dt);
      g.enemies.update(dt);
      g.phys.step(dt);
      // loose debris that isn't owned by a chunk: keep the newest 260
      if (g.extraEnts.length > 260) { for (const e of g.extraEnts.splice(0, g.extraEnts.length - 260)) if (!e.keepDynamic) g.phys.remove(e); }
      for (const e of g.extraEnts) if (e.fellOut || (e.body && e.body.translation().y < -40)) g.phys.remove(e);
      g.extraEnts = g.extraEnts.filter(e => !e.dead);
      for (const pl of Object.values(g.world.pools)) pl.flush();
      g.fx.update(dt);
      // shield follows the hand side
      const S = g.shield;
      S.k += ((S.active ? 1 : 0) - S.k) * Math.min(1, dt * 12);
      S.hitT = Math.max(0, S.hitT - dt);
      shieldMesh.visible = S.k > 0.02;
      shieldMesh.position.set(S.side === 'L' ? -0.2 : 0.2, -0.08, -0.95);
      disc.material.opacity = 0.22 * S.k + S.hitT; rim.material.opacity = S.k;
      rim.rotation.z += dt * 2;
      if (S.active && Math.random() < 0.75) {
        const a = Math.random() * 6.28; const p = new V3(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0);
        shieldMesh.localToWorld(p);
        const opt = g.moves.element.id === 'fire' ? { mode: 1, drag: 2 } :
          { color: g.moves.element.id === 'water' ? [0.28, 0.7, 1] : [0.8, 0.94, 1], drag: 2 };
        g.fx.add.spawn(p.x, p.y, p.z, 0, 0.4, 0, 0.05, 0.25, opt);
      }
      // sun + shadow follow the player
      sun.target.position.copy(P.pos);
      sun.position.copy(P.pos).addScaledVector(SUN_DIR, 80);
      sky.position.copy(camera.position);
      clouds.position.set(camera.position.x, 0, camera.position.z);
      hills.position.set(camera.position.x, 0, camera.position.z);
      clouds.rotation.y += dt * 0.004;
      water.position.set(Math.round(P.pos.x / 4) * 4, g.terrain.WATER, Math.round(P.pos.z / 4) * 4);
      water.material.uniforms.uTime.value = g.time;
      g.stepMs = performance.now() - t0;
      // render
      post.render(scene, camera, { t: 0.15, n: 0, _sunDir: SUN_DIR, sun });
      g.rig.render(renderer);
      // reticle
      g.ui.reticle(g.aim.x * innerWidth, g.aim.y * innerHeight, !GAME.trainer, !!(g.aim.enemy || g.aim.entity), g.aim.state);
      g.ui.update(dt);
      g.ui.ring(g.moves.ring, GAME.Elements.list);
      if (g.active) g.hud.draw(g.engine.state, `${g.engine.fps ? g.engine.fps.toFixed(0) : '–'} tracking fps · ${g.source && g.source.procMs ? g.source.procMs.toFixed(0) : '–'} ms`);
      // stats
      fpsN++; fpsT += dt;
      if (fpsT > 0.5) { fps = fpsN / fpsT; fpsN = 0; fpsT = 0; }
      statT += dt;
      if (statT > 0.25) {
        statT = 0;
        g.ui.stats(`${fps.toFixed(0)} fps · tracking ${g.engine.fps ? g.engine.fps.toFixed(0) : '–'} · physics ${g.phys.stepMs.toFixed(1)} ms, ${g.phys.awake || 0} moving · ${g.world.chunks.size} chunks · ${g.enemies.list.length} villagers · ${g.combat.burning.size} fires · seed ${seed}`);
      }
      quality(dt);
    }
    g.step = step;

    // compile every shader up front (shield, fireball cores, particles, lines):
    // a first-use compile mid-fight is a visible hitch
    {
      shieldMesh.visible = true;
      const core = g.fx.core(0xff7a1a, 0.2); core.position.set(0, -50, 0);
      const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new V3(), new V3(0, 1, 0)]),
        new THREE.LineBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true }));
      scene.add(line);
      g.fx.add.spawn(0, -50, 0, 0, 0, 0, 1, 0.1); g.fx.smoke.spawn(0, -50, 0, 0, 0, 0, 1, 0.1);
      g.fx.update(0.01);
      renderer.compile(scene, camera);
      post.render(scene, camera, null);
      scene.remove(line); g.fx.freeCore(core); shieldMesh.visible = false;
    }
    let last = performance.now();
    g.paused = false;
    function loop() {
      requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!g.paused) step(dt);
    }
    loop();

    // ---------- start / calibration ----------
    async function ensureSource() {
      if (g.source) return g.source;
      if (G.isSim) { g.source = new G.SimSource(g.engine); G.sim = g.source; return g.source; }
      if (!G.Tracker) await new Promise(r => addEventListener('gesture-tracker-ready', r, { once: true }));
      g.source = new G.Tracker(g.engine, { faceEnabled: false });
      return g.source;
    }
    function movePractice() {
      // every move, one after another (skippable)
      const sys = new GAME.MoveSystem(g.engine);
      sys.rightOnly = true;
      sys.setElement(g.moves.element.id);
      sys.sens = g.moves.sens; sys.noRing = true; sys.dry = true;
      return GAME.GESTURE_ORDER.map((gid) => {
        const m = sys.moves.find(x => x.g === gid);
        return { title: `${m.gesture} → ${m.name}`, text: m.how + '.', reset() { sys.drain(); for (const h of sys.holds) h.ending = true; sys.holds.length = 0; },
          detect: (s, dt) => { sys.modifier = !!P.keys.KeyF; sys.update(s, dt); return sys.drain().some(e => e.move.g === gid); },
          hint: (s) => { const h = s.hands.R || s.hands.L; return h ? `R <b>${s.hands.R ? s.hands.R.shape || s.hands.R.pose : '–'}</b> · L <b>${s.hands.L ? s.hands.L.shape || s.hands.L.pose : '–'}</b> · palm ${h.palmDir} · pinch ${h.pinched >= 0 ? ['index', 'middle', 'ring', 'pinky'][h.pinched] : '–'}` : '<span class="bad">Show your hands</span>'; } };
      });
    }
    async function start(mode) {
      $('intro').style.display = 'none';
      document.activeElement?.blur();
      if (mode === 'keys') { g.active = false; g.toast('Keyboard mode: WASD move · drag to look · 1–0 / ⇧1–0 cast'); return; }
      const src = await ensureSource();
      const go = async () => {
        if (src.status !== 'running') await src.start(g.engine.calib.deviceId || undefined);
        g.active = src.status === 'running';
        if (!g.active) { $('intro').style.display = ''; $('msg').textContent = src.error || 'Camera unavailable'; return; }
        g.hud.setVisible(true);
        g.toast('WASD move · Q/E turn · Z/X look up/down · C switch element');
        if (G.telemetryEvent) G.telemetryEvent('game', { state: 'playing', seed });
      };
      const train = (o) => GAME.runTraining(Object.assign({ engine: g.engine, tracker: src, rightOnly: true, getModifier: () => P.keys.KeyF, startLabel: 'Play',
        onDone: () => { applySens(); go(); }, onCancel: () => { $('intro').style.display = ''; } }, o));
      if (mode === 'practice') G.runCalibration({ engine: g.engine, tracker: src, TrackerClass: G.isSim ? G.SimSource : G.Tracker,
        skipCore: true, practice: movePractice(), title: 'Moves · practice', startLabel: 'Play', onDone: go, onCancel: () => { $('intro').style.display = ''; } });
      else if (mode === 'train') train({ sections: ['shapes'] });
      else if (mode === 'retrain') train({ sections: ['gestures', 'tune'] });
      else go();
    }
    $('startBtn').addEventListener('click', () => start('play'));
    $('keysBtn').addEventListener('click', () => start('keys'));
    $('trainBtn').addEventListener('click', () => start('train'));
    $('retrainBtn').addEventListener('click', () => start('retrain'));
    $('practiceBtn').addEventListener('click', () => start('practice'));
    $('newBtn').addEventListener('click', () => { location.search = ''; });
    $('menuBtn').addEventListener('click', () => {
      $('intro').style.display = '';
      P.keys = {};
      for (const hold of g.moves.holds) hold.ending = true;
      g.moves.drain();
    });
    $('seedLbl').textContent = seed;
    g.start = start;

    // ---------- test hooks (sim-driven, synchronous: rAF throttles in background panes) ----------
    g.test = {
      // advance n frames of 1/30 s, feeding the gesture engine a sim frame each time
      run(n, mutate) {
        const st = G.simDefaults ? (g._simState || (g._simState = G.simDefaults())) : null;
        g._simT = g._simT || 1000;
        for (let i = 0; i < n; i++) {
          if (mutate) mutate(st, i);
          if (st) { g._simT += 33; g.engine.process(G.simFrame(st, g._simT)); }
          step(1 / 30);
        }
        return g.engine.state;
      },
      reset() { g._simState = G.simDefaults(); },
      fired: [],
    };
    G.telemetryEvent && G.telemetryEvent('game', { state: 'boot', seed });
    window.GAME_READY = true;
    $('loading').style.display = 'none';
  }

  function waitRapier() {
    if (window.RAPIER) return Promise.resolve(window.RAPIER);
    return new Promise((res) => addEventListener('rapier-ready', () => res(window.RAPIER), { once: true }));
  }
  waitRapier().then(boot).catch((e) => { console.error(e); $('loading').textContent = 'Failed to start: ' + e.message; });
})();
