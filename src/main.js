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
  for (const [id, name, color] of [['water', 'Water', '#3fa8ff'], ['earth', 'Earth', '#b08a52'], ['air', 'Air', '#cfe8f0']])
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
    renderer.toneMappingExposure = 0.85;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    $('stage').appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 420);
    camera.rotation.order = 'YXZ';
    scene.add(camera);
    const post = new GAME.PostFX(renderer, 'animated');
    post.uF.inkK.value = 0.85; post.uF.halftoneK.value = 0.35;

    // painted sky + fog
    const SKY = { top: 0x3f86d6, mid: 0x8cc4ec, bot: 0xffe0b0, fog: 0xb9d6ea };
    const skyU = { top: { value: C(SKY.top) }, mid: { value: C(SKY.mid) }, bot: { value: C(SKY.bot) } };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(380, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;
        void main(){ float y = normalize(vP).y;
          vec3 c = mix(bot, mid, smoothstep(-0.02, 0.18, y)); c = mix(c, top, smoothstep(0.18, 0.7, y));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <encodings_fragment>
        }`,
    }));
    sky.renderOrder = -1;
    scene.add(sky);
    scene.fog = new THREE.Fog(C(SKY.fog), 55, 112);
    // toon clouds
    const clouds = new THREE.Group();
    const cloudMat = new THREE.MeshToonMaterial({ color: C(0xffffff), fog: false, gradientMap: null, emissive: C(0x8a9ab0), emissiveIntensity: 0.5 });
    const crng = GAME.rng(seed ^ 77);
    for (let i = 0; i < 14; i++) {
      const cg = new THREE.Group();
      for (let j = 0; j < 4; j++) {
        const b = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), cloudMat);
        b.position.set((j - 1.5) * 9 + crng() * 4, crng() * 4, crng() * 6);
        b.scale.set(9 + crng() * 6, 4 + crng() * 3, 7 + crng() * 4);
        cg.add(b);
      }
      const a = crng() * 6.28, d = 250 + crng() * 80;
      cg.position.set(Math.cos(a) * d, 70 + crng() * 50, Math.sin(a) * d);
      cg.lookAt(0, cg.position.y, 0);
      clouds.add(cg);
    }
    scene.add(clouds);

    const hemi = new THREE.HemisphereLight(C(0xdcecff), C(0x6a5a40), 0.75);
    const sun = new THREE.DirectionalLight(C(0xfff0d8), 2.0);
    const SUN_DIR = new V3(-0.45, 0.8, 0.35).normalize();
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 1, far: 160 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
    scene.add(hemi, sun, sun.target);

    // water: one plane that follows the player, scrolling cartoon ripples
    const wcv = document.createElement('canvas'); wcv.width = wcv.height = 128;
    const wc = wcv.getContext('2d');
    wc.fillStyle = '#2f9fbf'; wc.fillRect(0, 0, 128, 128);
    wc.strokeStyle = 'rgba(210,245,255,0.55)'; wc.lineWidth = 3;
    for (let i = 0; i < 6; i++) { const y = 10 + i * 21; wc.beginPath(); for (let x = 0; x <= 128; x += 4) wc.lineTo(x, y + Math.sin(x / 128 * Math.PI * 4 + i) * 4); wc.stroke(); }
    const wtex = new THREE.CanvasTexture(wcv); wtex.wrapS = wtex.wrapT = THREE.RepeatWrapping; wtex.repeat.set(40, 40); wtex.encoding = THREE.sRGBEncoding;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2),
      new THREE.MeshToonMaterial({ map: wtex, color: C(0xffffff), transparent: true, opacity: 0.82, gradientMap: null }));
    water.position.y = 0; water.renderOrder = 1;
    water.receiveShadow = true;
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
    g.enemies = new GAME.Enemies(g);
    const spawn = new V3(g.terrain.spawn.x, g.terrain.surface(g.terrain.spawn.x, g.terrain.spawn.z) + 0.1, g.terrain.spawn.z);
    // build the 3×3 around the spawn before the player exists, so it lands on ground
    for (let i = 0; i < 9; i++) g.world.update(spawn, 1);
    g.player = new GAME.Player(g, spawn);
    g.engine = new G.Engine();
    g.moves = new GAME.MoveSystem(g.engine);
    g.moves.setElement('fire');
    g.ui = new GAME.UI(g);
    g.ui.buildMoves(g.moves.element);
    g.hud = new G.GestureHUD({ visible: false });
    g.rig = new G.HandRig('bender');
    // fire-bender bracers
    for (const s of ['L', 'R']) g.rig.hands[s].band.material.color.copy(C(0xc0461a));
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
      on(side) { this.active = true; this.side = side; },
      off() { this.active = false; },
      hit() { this.hitT = 0.3; },
      blocks(p) {
        if (!this.active) return false;
        const to = p.clone().sub(camera.position); const d = to.length();
        return d < 2.6 && to.normalize().dot(camera.getWorldDirection(new V3())) > 0.35;
      },
    };

    // ---------- aiming ----------
    const _q = new THREE.Quaternion();
    g.handPos = (side) => {
      const p = side && g.rig.isShown(side) ? g.rig.worldPoint(side, 9) : null;
      if (p) return p;
      return new V3(side === 'L' ? -0.28 : side === 'R' ? 0.28 : 0, -0.28, -0.6).applyMatrix4(camera.matrixWorld);
    };
    // view direction bent toward where the hand is, then nudged onto a nearby foe
    g.aimDir = (side) => {
      const d = camera.getWorldDirection(new V3());
      const st = g.engine.state;
      const h = side && st && st.hands[side];
      if (h) {
        const sx = side === 'R' ? -0.45 : 0.45;
        const yaw = clamp((h.rel.x - sx) * 0.32, -0.4, 0.4);
        const pitch = clamp(-(h.rel.y - 0.15) * 0.3, -0.3, 0.35);
        const right = new V3().crossVectors(d, camera.up).normalize();
        d.applyQuaternion(_q.setFromAxisAngle(camera.up, yaw)).applyQuaternion(_q.setFromAxisAngle(right, pitch));
      }
      const foe = g.enemies.inCone(camera.position, d, 45, 0.16)[0];
      if (foe) d.lerp(foe.center().clone().sub(camera.position).normalize(), 0.7).normalize();
      return d;
    };
    g.aimPoint = (side, max = 40) => {
      const d = g.aimDir(side);
      const foe = g.enemies.inCone(camera.position, d, max, 0.1)[0];
      if (foe) return { point: foe.pos.clone(), enemy: foe };
      const hit = g.phys.ray(camera.position, d, max, g.player.collider);
      if (hit) return { point: hit.point, entity: hit.entity, normal: hit.normal };
      const p = camera.position.clone().addScaledVector(d, max);
      p.y = g.terrain.surface(p.x, p.z);
      return { point: p };
    };
    g.castById = (id) => {
      const m = g.moves.element.moves.find(x => x.id === id);
      if (!m) return;
      const side = g.lastSide || 'R';
      g.moves.force(id, side, m.keep ? { holdFor: id === 'meteor' ? 1.6 : 2.5, thrown: true } : {});
    };
    g.onKill = (e) => { if (e.type !== 'golem') g.popup(e.type === 'beast' ? 'SPIRIT BEAST DOWN' : 'BANDIT DOWN', '#ffd28a'); };

    // ---------- gesture → moves ----------
    g.engine.on('frame', (state) => {
      if (!g.active) return;
      g.moves.update(state, state.dt);
      for (const s of ['L', 'R']) { const h = state.hands[s]; if (h && h.speed > 1.5) g.lastSide = s; }
    });
    g.moves.onSwitch = (id, ok) => {
      if (ok) { g.ui.buildMoves(GAME.Elements.byId[id]); g.popup(GAME.Elements.byId[id].name.toUpperCase(), GAME.Elements.byId[id].color); }
      else g.toast(`${GAME.Elements.byId[id].name} bending comes later — staying with ${g.moves.element.name}`);
    };

    // ---------- input fallbacks ----------
    const P = g.player;
    addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      P.keys[e.code] = true;
      if (e.code === 'KeyH') g.hud.setVisible(!g.hud.visible);
      if (e.code === 'KeyM') $('moves').classList.toggle('min');
      if (e.code === 'KeyC') { P.recenter(); g.toast('Sit naturally — re-centring your lean'); }
      const dm = /^Digit(\d)$/.exec(e.code);
      if (dm && g.active) {
        const n = (+dm[1] + 9) % 10 + (e.shiftKey ? 10 : 0);
        const id = GAME.MOVE_ORDER[n];
        if (id) g.castById(id);
      }
    });
    addEventListener('keyup', (e) => { P.keys[e.code] = false; });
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

    // ---------- the frame ----------
    const _sun = new V3();
    let statT = 0, fpsN = 0, fps = 0, fpsT = 0;
    function step(dt) {
      g.time += dt;
      const t0 = performance.now();
      g.world.update(P.pos, 1);
      P.update(dt, g.active ? g.engine.state : null, g.moves.look);
      // moves
      for (const ev of g.moves.drain()) {
        try {
          if (ev.hold) { if (ev.move.start) ev.move.start(g, ev); }
          else if (ev.move.cast) ev.move.cast(g, ev);
        } catch (err) { console.error('[move]', ev.id, err); }
        if (ev.side) g.lastSide = ev.side;
        g.ui.flash(ev.id);
        if (!['jab'].includes(ev.id)) g.popup(ev.move.name.toUpperCase());
        if (G.telemetryEvent) G.telemetryEvent('move', { id: ev.id, side: ev.side || 'both', forced: !!ev.forced });
      }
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
      P.applyCamera(camera, g.fx.shake);
      // shield follows the hand side
      const S = g.shield;
      S.k += ((S.active ? 1 : 0) - S.k) * Math.min(1, dt * 12);
      S.hitT = Math.max(0, S.hitT - dt);
      shieldMesh.visible = S.k > 0.02;
      shieldMesh.position.set(S.side === 'L' ? -0.2 : 0.2, -0.08, -0.95);
      disc.material.opacity = 0.22 * S.k + S.hitT; rim.material.opacity = S.k;
      rim.rotation.z += dt * 2;
      if (S.active && Math.random() < 0.9) {
        const a = Math.random() * 6.28; const p = new V3(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 0);
        shieldMesh.localToWorld(p);
        g.fx.add.spawn(p.x, p.y, p.z, 0, 0.4, 0, 0.05, 0.25, { mode: 1, drag: 2 });
      }
      // sun + shadow follow the player
      sun.target.position.copy(P.pos);
      sun.position.copy(P.pos).addScaledVector(SUN_DIR, 80);
      sky.position.copy(camera.position);
      clouds.position.set(camera.position.x, 0, camera.position.z);
      clouds.rotation.y += dt * 0.004;
      water.position.set(Math.round(P.pos.x / 4) * 4, g.terrain.WATER, Math.round(P.pos.z / 4) * 4);
      wtex.offset.set((water.position.x / 300) * 40 + g.time * 0.02, -(water.position.z / 300) * 40 + g.time * 0.012);
      g.stepMs = performance.now() - t0;
      // render
      post.render(scene, camera, { t: 0.15, n: 0, _sunDir: SUN_DIR, sun });
      g.rig.sync(camera);
      g.rig.update(g.active ? g.engine.state : null, dt);
      g.rig.render(renderer);
      // reticle: where the most recently used hand would shoot
      if (g.active && g.engine.state) {
        const d = g.aimDir(g.lastSide || 'R');
        const p = camera.position.clone().addScaledVector(d, 20).project(camera);
        g.ui.reticle((p.x * 0.5 + 0.5) * innerWidth, (-p.y * 0.5 + 0.5) * innerHeight, p.z < 1);
      } else g.ui.reticle(innerWidth / 2, innerHeight / 2, true);
      g.ui.update(dt);
      g.ui.ring(g.moves.ring, GAME.Elements.list);
      if (g.active) g.hud.draw(g.engine.state, `${g.engine.fps ? g.engine.fps.toFixed(0) : '–'} tracking fps · ${g.source && g.source.procMs ? g.source.procMs.toFixed(0) : '–'} ms`);
      // stats
      fpsN++; fpsT += dt;
      if (fpsT > 0.5) { fps = fpsN / fpsT; fpsN = 0; fpsT = 0; }
      statT += dt;
      if (statT > 0.25) {
        statT = 0;
        g.ui.stats(`${fps.toFixed(0)} fps · tracking ${g.engine.fps ? g.engine.fps.toFixed(0) : '–'} · physics ${g.phys.stepMs.toFixed(1)} ms, ${g.phys.awake || 0} moving · ${g.world.chunks.size} chunks · ${g.enemies.list.filter(e => e.alive).length} foes · ${g.combat.burning.size} fires · seed ${seed}`);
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
      g.source = new G.Tracker(g.engine);
      return g.source;
    }
    function practice() {
      const steps = [];
      const sys = new GAME.MoveSystem(g.engine);
      sys.setElement('fire');
      const want = ['look', 'jab', 'shield', 'whip', 'flamethrower', 'darts'];
      for (const id of want) {
        if (id === 'look') {
          steps.push({ title: 'Look around', text: 'Make 🤙 (thumb + pinky out) with EITHER hand, then move that hand left or right to turn. Drop the pose to stop.',
            reset() {}, detect: (s) => ['L', 'R'].some(k => s.hands[k] && s.hands[k].pose === 'shaka') && Math.abs(sys.look.yawRate) > 0.6,
            hint: (s) => { const h = s.hands.R || s.hands.L; sys.update(s, s.dt); return h ? `Reads as <b>${h.pose}</b>` : '<span class="bad">Show your hand</span>'; } });
          continue;
        }
        const m = sys.element.moves.find(x => x.id === id);
        steps.push({ title: m.name, text: m.how + '.', reset() { sys.drain(); },
          detect: (s, dt) => { sys.update(s, dt); return sys.drain().some(e => e.id === id); },
          hint: (s) => { const h = s.hands.R || s.hands.L; return h ? `Reads as <b>${h.pose}</b> · palm ${h.palmDir} · push ${h.vz.toFixed(1)}/s` : '<span class="bad">Show your hands</span>'; } });
      }
      return steps;
    }
    function movePractice() {
      // every move, one after another (skippable)
      const sys = new GAME.MoveSystem(g.engine);
      sys.setElement('fire');
      return GAME.MOVE_ORDER.map((id) => {
        const m = sys.element.moves.find(x => x.id === id);
        return { title: `${m.name} ${({ 1: '✅', 2: '⚠️', 3: '⚠️⚠️' })[m.tier]}`, text: m.how + '.', reset() { sys.drain(); for (const h of sys.holds) h.ending = true; sys.holds.length = 0; },
          detect: (s, dt) => { sys.update(s, dt); return sys.drain().some(e => e.id === id); },
          hint: (s) => { const h = s.hands.R || s.hands.L; return h ? `R <b>${s.hands.R ? s.hands.R.pose : '–'}</b> · L <b>${s.hands.L ? s.hands.L.pose : '–'}</b> · palm ${h.palmDir} · pinch ${h.pinched >= 0 ? ['index', 'middle', 'ring', 'pinky'][h.pinched] : '–'}` : '<span class="bad">Show your hands</span>'; } };
      });
    }
    async function start(mode) {
      $('intro').style.display = 'none';
      if (mode === 'keys') { g.active = false; g.toast('Keyboard mode: WASD move · drag to look · 1–0 / ⇧1–0 cast'); return; }
      const src = await ensureSource();
      const go = async () => {
        if (src.status !== 'running') await src.start(g.engine.calib.deviceId || undefined);
        g.active = src.status === 'running';
        if (!g.active) { $('intro').style.display = ''; $('msg').textContent = src.error || 'Camera unavailable'; return; }
        g.hud.setVisible(true);
        g.player.recenter();
        g.toast('Lean in to walk · 🤙 to look · prayer hands to switch element · C re-centres');
        if (G.telemetryEvent) G.telemetryEvent('game', { state: 'playing', seed });
      };
      const cal = (opts) => G.runCalibration(Object.assign({ engine: g.engine, tracker: src, TrackerClass: G.isSim ? G.SimSource : G.Tracker,
        title: 'Bending World · webcam setup', startLabel: 'Play', skip: ['head'],
        texts: { lean: 'Lean your body to the left, then to the right. Leaning sideways strafes.' },
        onDone: go, onCancel: () => { $('intro').style.display = ''; } }, opts));
      if (mode === 'practice') cal({ skipCore: true, practice: movePractice(), title: 'Fire moves · practice', startLabel: 'Play' });
      else if (mode === 'recal' || !g.engine.calib.done) cal({ practice: practice() });
      else go();
    }
    $('startBtn').addEventListener('click', () => start('play'));
    $('keysBtn').addEventListener('click', () => start('keys'));
    $('calBtn').addEventListener('click', () => start('recal'));
    $('practiceBtn').addEventListener('click', () => start('practice'));
    $('newBtn').addEventListener('click', () => { location.search = ''; });
    $('menuBtn').addEventListener('click', () => { $('intro').style.display = ''; });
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
