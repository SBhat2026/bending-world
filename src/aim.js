// 3D hand-ray aiming (see AIMING_PLAN.md, phase 1 + 2B).
//
// The ray starts halfway between the right shoulder and the right wrist and
// passes through the palm centre (Ultraleap's far-field recipe: a wrist ray
// jitters, a shoulder ray feels disconnected, the midpoint keeps the best of
// both). In first person the eye is the camera, so the shoulder sits at a
// fixed spot in camera space, which makes the origin very stable.
//
// On top: per-axis One Euro smoothing tuned for aiming, a reset when the hand
// reappears or jumps, ~70 ms of constant-velocity prediction (hides webcam
// lag, off when the hand is nearly still), and a confidence state.
(function () {
  const G = window.GESTURE;
  const GAME = window.GAME;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const CFG = {
    shoulder: [0.19, -0.25, 0.02],  // right shoulder, camera-local metres (eye = origin)
    gain: 2.0,                       // angle multiplier: a comfortable arm sweep (~±20 cm) covers the view
    yawMax: 0.85, pitchMax: 0.65,    // rad
    pitchBias: -0.26,                // rad: palm in front of the shoulder sits above the ray origin; this makes that pose aim dead ahead
    predictS: 0.07,                  // s of prediction
    predictFloor: 0.35,              // rad/s: slower than this, no prediction (no overshoot at rest)
    predictMax: 0.1,                 // rad: never lead by more than this
    jumpM: 0.12,                     // m of palm travel in one frame = a teleport → reset filters
    weakFps: 15,                     // tracking below this is "weak"
    lostAfter: 0.3,                  // s without a hand → "lost" (aim eases back to centre)
  };

  class HandRay {
    constructor() {
      this.fYaw = new G.OneEuro(1.3, 0.6);
      this.fPitch = new G.OneEuro(1.3, 0.6);
      this.yaw = 0; this.pitch = 0;
      this.wYaw = 0; this.wPitch = 0;        // angular velocity, rad/s
      this.prev = null; this.lastPalm = null;
      this.lostT = 9; this.t = 0;
      this.state = 'lost';
      this.origin = [CFG.shoulder[0], CFG.shoulder[1], CFG.shoulder[2]];
      this.dir = [0, 0, -1];
    }
    reset() { this.fYaw.reset(); this.fPitch.reset(); this.prev = null; this.wYaw = this.wPitch = 0; }

    // h: engine hand state for the aiming hand (or null); fps: tracking fps
    update(h, dt, fps) {
      this.t += dt;
      if (!h || !h.wf) {
        this.lostT += dt;
        this.state = this.lostT < CFG.lostAfter ? 'weak' : 'lost';
        if (this.state === 'lost') {
          // ease back to the centre so a lost hand never leaves the aim stranded
          const k = Math.min(1, dt * 3);
          this.yaw -= this.yaw * k; this.pitch -= this.pitch * k;
          this.reset();
        }
        return this._out();
      }
      // palm centre and wrist, camera-local
      const palm = G.handLocalPos(h);
      const wf = h.wf;
      let cx = 0, cy = 0, cz = 0;
      for (const i of [0, 5, 9, 13, 17]) { cx += wf[i][0] / 5; cy += wf[i][1] / 5; cz += wf[i][2] / 5; }
      const wrist = [palm[0] + wf[0][0] - cx, palm[1] + wf[0][1] - cy, palm[2] + wf[0][2] - cz];
      const S = CFG.shoulder;
      const o = [(S[0] + wrist[0]) / 2, (S[1] + wrist[1]) / 2, (S[2] + wrist[2]) / 2];
      const d = [palm[0] - o[0], palm[1] - o[1], palm[2] - o[2]];
      // re-acquired or teleported → start the filters fresh
      if (this.lostT > 0.15 || (this.lastPalm &&
          Math.hypot(palm[0] - this.lastPalm[0], palm[1] - this.lastPalm[1], palm[2] - this.lastPalm[2]) > CFG.jumpM)) this.reset();
      this.lastPalm = palm; this.lostT = 0;
      this.origin = o;

      const rawYaw = Math.atan2(d[0], -d[2]);
      const rawPitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) + CFG.pitchBias;
      const tms = this.t * 1000;
      const yaw = this.fYaw.filter(clamp(rawYaw * CFG.gain, -CFG.yawMax, CFG.yawMax), tms);
      const pitch = this.fPitch.filter(clamp(rawPitch * CFG.gain, -CFG.pitchMax, CFG.pitchMax), tms);
      if (this.prev && dt > 0) {
        const k = Math.min(1, dt * 15);
        this.wYaw += ((yaw - this.prev.yaw) / dt - this.wYaw) * k;
        this.wPitch += ((pitch - this.prev.pitch) / dt - this.wPitch) * k;
      }
      this.prev = { yaw, pitch };
      this.yaw = yaw; this.pitch = pitch;
      this.state = fps && fps < CFG.weakFps ? 'weak' : 'ok';
      return this._out();
    }

    _out() {
      // lead the aim by ~70 ms when the hand is clearly moving
      let y = this.yaw, p = this.pitch;
      if (this.state === 'ok') {
        if (Math.abs(this.wYaw) > CFG.predictFloor) y += clamp(this.wYaw * CFG.predictS, -CFG.predictMax, CFG.predictMax);
        if (Math.abs(this.wPitch) > CFG.predictFloor) p += clamp(this.wPitch * CFG.predictS, -CFG.predictMax, CFG.predictMax);
      }
      y = clamp(y, -CFG.yawMax, CFG.yawMax); p = clamp(p, -CFG.pitchMax, CFG.pitchMax);
      this.dir = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
      return { origin: this.origin, dir: this.dir, state: this.state, yaw: y, pitch: p };
    }
  }

  GAME.HandRay = HandRay;
  GAME.AIM_CFG = CFG;
})();
