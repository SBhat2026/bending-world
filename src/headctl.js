// Head + eyes → locomotion, turning and aim.
//   lean head toward the screen  → walk (further = run); sit back → back up
//   lean head sideways           → strafe
//   turn head past a small dead zone → the view keeps turning that way
//   eyes pick the general area (trained gaze model, heavily smoothed); within
//   that area the nose fine-tunes the exact point: small head moves inside the
//   turn dead zone shift the aim inside a small arc around the gaze point.
// All head values arrive normalized by training (state.face.head: yaw, pitch,
// side, lean ≈ ±1 at the player's comfortable extreme).
(function () {
  const GAME = window.GAME;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const shape = (d, dz, full, pw = 1.3) => {
    const m = Math.max(0, Math.abs(d) - dz) / Math.max(1e-3, full - dz);
    return Math.sign(d) * Math.min(1.3, Math.pow(m, pw));
  };

  const CFG = {
    walkOn: 0.16, walkFull: 0.8, backOn: 0.24,
    strafeOn: 0.28, strafeFull: 0.95,
    turnDz: 0.3, turnFull: 1.0, turnMax: 1.9,       // rad/s at a full turn
    pitchDz: 0.45, pitchMax: 0.9,
    arc: 0.085,                                      // nose fine-aim radius (screen fraction)
    noseGain: 0.3,                                   // screen per normalized head unit
    saccade: 0.13,                                   // gaze jump that re-targets the coarse point
  };

  class HeadControl {
    constructor() {
      this.cfg = CFG;
      this.n = { yaw: 0, pitch: 0, side: 0, lean: 0, seedT: 0 };   // neutral (re-seeded at play start)
      this.walk = 0; this.strafe = 0; this.yawRate = 0; this.pitchRate = 0;
      this.coarse = { x: 0.5, y: 0.5 }; this.fine = { x: 0, y: 0 };
      this.anchor = null; this.jumpT = 0;
      this.aim = { x: 0.5, y: 0.5 };
      this.present = false; this.hasGaze = false;
      this.dbg = { lean: 0, side: 0, yaw: 0, pitch: 0 };
    }
    recenter() { this.n.seedT = 0; }

    update(face, dt) {
      const N = this.n, C = this.cfg;
      if (!face || !face.present || !face.head) {
        this.present = false;
        this.walk *= 0.85; this.strafe *= 0.85; this.yawRate *= 0.8; this.pitchRate *= 0.8;
        N.seedT = Math.min(N.seedT, 0.35);
        return;
      }
      this.present = true;
      const h = face.head;
      // the first ~0.7 s (or after recenter()) defines this sitting's neutral
      if (N.seedT < 0.7) {
        const k = N.seedT === 0 ? 1 : Math.min(1, dt * 6);
        N.yaw += (h.yaw - N.yaw) * k; N.pitch += (h.pitch - N.pitch) * k;
        N.side += (h.side - N.side) * k; N.lean += (h.lean - N.lean) * k;
        N.seedT += dt;
        this.walk = this.strafe = this.yawRate = this.pitchRate = 0;
      }
      const dLean = h.lean - N.lean, dSide = h.side - N.side, dYaw = h.yaw - N.yaw, dPitch = h.pitch - N.pitch;
      this.dbg = { lean: dLean, side: dSide, yaw: dYaw, pitch: dPitch };
      if (N.seedT >= 0.7) {
        // walk / run / back up
        let w = 0;
        if (dLean > C.walkOn) w = Math.min(1.35, 0.3 + 0.75 * (dLean - C.walkOn) / (C.walkFull - C.walkOn));
        else if (dLean < -C.backOn) w = -Math.min(1, 0.3 + 0.7 * (-dLean - C.backOn) / (C.walkFull - C.backOn));
        this.walk += (w - this.walk) * Math.min(1, dt * 8);
        const s = Math.abs(dSide) > C.strafeOn ? Math.sign(dSide) * Math.min(1, 0.3 + 0.7 * (Math.abs(dSide) - C.strafeOn) / (C.strafeFull - C.strafeOn)) : 0;
        this.strafe += (s - this.strafe) * Math.min(1, dt * 8);
        // turn: +yaw = head turned right → view turns right (three.js yaw decreases)
        this.yawRate = -shape(dYaw, C.turnDz, C.turnFull) * C.turnMax;
        this.pitchRate = shape(dPitch, C.pitchDz, 1.2) * C.pitchMax;
        // posture drifts: re-centre slowly while nothing is being asked for
        const quiet = Math.abs(dLean) < C.walkOn * 0.7 && Math.abs(dSide) < C.strafeOn * 0.7 && Math.abs(dYaw) < C.turnDz * 0.6;
        if (quiet) {
          const k = Math.min(1, dt / 20);
          N.lean += (h.lean - N.lean) * k; N.side += (h.side - N.side) * k;
          N.yaw += (h.yaw - N.yaw) * k; N.pitch += (h.pitch - N.pitch) * k;
        }
      }

      // ---- aim ----
      const gz = face.gaze;
      this.hasGaze = !!gz;
      const insideYaw = clamp(dYaw, -C.turnDz, C.turnDz), insidePitch = clamp(dPitch, -C.pitchDz, C.pitchDz);
      if (gz) {
        const dx = gz.x - this.coarse.x, dy = gz.y - this.coarse.y;
        const far = Math.hypot(dx, dy) > C.saccade;
        this.jumpT = far ? this.jumpT + dt : 0;
        if (this.jumpT > 0.09) {
          // eyes moved somewhere new: follow quickly, re-anchor the nose there
          this.coarse.x += dx * Math.min(1, dt * 14); this.coarse.y += dy * Math.min(1, dt * 14);
          this.anchor = { yaw: insideYaw, pitch: insidePitch };
        } else {
          this.coarse.x += dx * Math.min(1, dt * 0.9); this.coarse.y += dy * Math.min(1, dt * 0.9);
        }
        if (!this.anchor) this.anchor = { yaw: insideYaw, pitch: insidePitch };
        // the anchor leaks toward the current pose so a held offset fades back
        this.anchor.yaw += (insideYaw - this.anchor.yaw) * Math.min(1, dt / 3.5);
        this.anchor.pitch += (insidePitch - this.anchor.pitch) * Math.min(1, dt / 3.5);
        const fx = (insideYaw - this.anchor.yaw) * C.noseGain, fy = -(insidePitch - this.anchor.pitch) * C.noseGain;
        const r = Math.hypot(fx, fy), lim = r > C.arc ? C.arc / r : 1;
        this.fine.x = fx * lim; this.fine.y = fy * lim;
      } else {
        // no gaze model: head pointing around the screen centre
        this.coarse.x += (0.5 - this.coarse.x) * Math.min(1, dt * 3); this.coarse.y += (0.5 - this.coarse.y) * Math.min(1, dt * 3);
        this.fine.x = insideYaw / C.turnDz * 0.3; this.fine.y = -insidePitch / C.pitchDz * 0.25;
      }
      const ax = clamp(this.coarse.x + this.fine.x, 0.03, 0.97), ay = clamp(this.coarse.y + this.fine.y, 0.05, 0.95);
      this.aim.x += (ax - this.aim.x) * Math.min(1, dt * 18);
      this.aim.y += (ay - this.aim.y) * Math.min(1, dt * 18);
    }
  }
  GAME.HeadControl = HeadControl;
})();
