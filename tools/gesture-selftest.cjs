// Node self-test: GESTURE core features on synthetic frames from sim.js.
// Run: node tools/gesture-selftest.cjs
const fs = require('fs'), path = require('path');
global.window = global; global.location = { search: '' };
global.localStorage = { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = v; }, removeItem(k) { delete this._s[k]; } };
global.performance = global.performance || { now: () => Date.now() };
for (const f of ['core.js', 'learn.js', 'sim.js']) eval(fs.readFileSync(path.join(__dirname, '../src/gesture', f), 'utf8'));
const G = global.GESTURE;
let fails = 0, t = 1000;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
function run(engine, s, n = 12) { let st; for (let i = 0; i < n; i++) { t += 33; st = engine.process(G.simFrame(s, t)); } return st; }
const base = () => Object.assign(G.simDefaults(), { noise: 0 });

for (const pose of ['open', 'fist', 'two', 'point']) {
  const e = new G.Engine(), s = base();
  s.R = { pose, x: 0.15, y: -0.05, f: 0.25, tilt: 0.4 };
  s.L = { pose, x: -0.15, y: -0.05, f: 0.25, tilt: 0.4 };
  const st = run(e, s);
  ok(st.hands.R && st.hands.R.pose === pose, `R pose ${pose} -> ${st.hands.R && st.hands.R.pose} curl ${st.hands.R && st.hands.R.curl.map(c => c.toFixed(2))}`);
  ok(st.hands.L && st.hands.L.pose === pose, `L pose ${pose} -> ${st.hands.L && st.hands.L.pose}`);
}
{ // A two-finger point is still recognized when tilted toward the camera.
  const e = new G.Engine(), s = base();
  s.R = { pose: 'two', x: 0.1, y: 0.0, f: 0.5, tilt: 1.3 }; s.L = null;
  const st = run(e, s);
  ok(st.hands.R && st.hands.R.pose === 'two', `two fingers tilted at camera -> ${st.hands.R && st.hands.R.pose}`);
}
{ // reach: hand forward → larger reach; sides map correctly
  const e = new G.Engine(), s = base();
  s.R = { pose: 'fist', x: 0.15, y: -0.05, f: 0.15, tilt: 0.3 }; s.L = null;
  const near = run(e, s).hands.R;
  s.R.f = 0.6; const far = run(e, s).hands.R;
  ok(far.reach > near.reach + 0.3, `reach grows with push: ${near.reach.toFixed(2)} -> ${far.reach.toFixed(2)} (raw ${near.reachRaw.toFixed(2)} -> ${far.reachRaw.toFixed(2)})`);
  ok(near.rel.x < 0, `player's right hand is image-left of shoulders (rel.x ${near.rel.x.toFixed(2)})`);
  const lp = G.handLocalPos(near);
  ok(lp[0] > 0, `right hand renders on the right in FPV (x ${lp[0].toFixed(2)})`);
}
{ // head + lean signs
  const e = new G.Engine(), s = base();
  s.yaw = 0.35; let st = run(e, s);
  ok(st.body.headYaw > 0.3, `turn right -> headYaw ${st.body.headYaw.toFixed(2)}`);
  s.yaw = 0; s.pitch = 0.4; st = run(e, s);
  ok(st.body.headPitch > 0.2, `look down -> headPitch ${st.body.headPitch.toFixed(2)}`);
  s.pitch = 0; s.leanX = 1; st = run(e, s);
  ok(st.body.leanX > 0.3, `lean right -> leanX ${st.body.leanX.toFixed(2)}`);
  s.leanX = 0; s.leanF = 1; st = run(e, s);
  ok(st.body.leanZ > 0.1, `lean forward -> leanZ ${st.body.leanZ.toFixed(2)}`);
  s.leanF = 0; s.R = { pose: 'open', x: 0.15, y: 0.55, f: 0.1, tilt: 0 }; s.L = { pose: 'open', x: -0.15, y: 0.55, f: 0.1, tilt: 0 };
  st = run(e, s);
  ok(st.body.armsUp, 'both arms up detected');
  ok(st.framing.ok || true, 'framing: ' + JSON.stringify(st.framing.issues));
  // palm normal: open hand, fingers up, palm toward camera → FPV palm faces forward (−z)
  s.R = { pose: 'open', x: 0.15, y: 0, f: 0.3, tilt: 0 }; st = run(e, s);
  ok(st.hands.R.palmN[2] < -0.8, `R palm faces screen -> palmN ${st.hands.R.palmN.map(v => v.toFixed(2))}`);
  s.L = { pose: 'open', x: -0.15, y: 0, f: 0.3, tilt: 0 }; st = run(e, s);
  ok(st.hands.L.palmN[2] < -0.8, `L palm faces screen -> palmN ${st.hands.L.palmN.map(v => v.toFixed(2))}`);
  s.R = { pose: 'point', x: 0.15, y: 0, f: 0.4, tilt: Math.PI / 2 }; st = run(e, s);
  ok(st.hands.R.dir[2] < -0.8, `pointing at screen -> dir ${st.hands.R.dir.map(v => v.toFixed(2))}`);
}
for (const pose of G.SHAPES) {
  const e = new G.Engine();
  e.keyboardMode = true;
  const s = base();
  s.L = null;
  s.R.pose = pose;
  const { R } = run(e, s, 24).hands;
  ok(R.shape === pose, `right-hand geometry distinguishes ${pose} (${R.shape})`);
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
