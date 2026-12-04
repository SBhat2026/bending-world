// Webcam → MediaPipe hands + upper-body pose + face (iris/head pose) → GESTURE.Engine.
// Everything runs on this machine; no frame ever leaves the browser.
// Loaded as an ES module so it can import the MediaPipe bundle; it publishes
// GESTURE.Tracker for the classic scripts and fires 'gesture-tracker-ready'.
const MP_VERSION = '1.2.3';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODELS = {
  hand: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};

const G = window.GESTURE = window.GESTURE || {};
let mp = null;   // lazily imported module

async function loadMP() {
  if (!mp) mp = await import(`${MP_BASE}/vision_bundle.mjs`);
  return mp;
}

class Tracker {
  constructor(engine, { faceEnabled = true } = {}) {
    this.faceEnabled = faceEnabled;
    this.engine = engine;
    this.video = null; this.stream = null;
    this.hand = null; this.pose = null; this.face = null;
    this.running = false; this.lastTs = 0; this.procMs = 0;
    this.status = 'idle';    // idle | loading | running | error
    this.error = null;
    this.delegate = 'GPU';
    this._frameN = 0;
    this._lumaCv = document.createElement('canvas');
    this._lumaCv.width = 32; this._lumaCv.height = 18;
    this._lumaCtx = this._lumaCv.getContext('2d', { willReadFrequently: true });
    this.raw = null;           // last raw detection counts, for telemetry
    G.lastSource = this;
  }

  // Cameras, including an iPhone over Continuity Camera. Labels only appear
  // once the page has camera permission.
  static async listCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter(d => d.kind === 'videoinput')
      .map(d => ({ id: d.deviceId, label: d.label || 'Camera' }));
  }

  async _models() {
    if (this.hand && this.pose && (!this.faceEnabled || this.face)) return;
    const { FilesetResolver, HandLandmarker, PoseLandmarker, FaceLandmarker } = await loadMP();
    const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    const make = async (delegate) => {
      this.hand = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.hand, delegate },
        runningMode: 'VIDEO', numHands: 2,
        // lower presence/tracking bars keep fast-moving hands tracked (fewer dropouts mid-move)
        minHandDetectionConfidence: 0.45, minHandPresenceConfidence: 0.35, minTrackingConfidence: 0.35,
      });
      this.pose = await PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.pose, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      // face: iris landmarks (gaze), blendshapes (eyeLook*), head pose matrix
      if (this.faceEnabled) this.face = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS.face, delegate },
        runningMode: 'VIDEO', numFaces: 1,
        outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
    };
    try { await make('GPU'); this.delegate = 'GPU'; }
    catch (e) {
      console.warn('[gesture] GPU delegate failed, falling back to CPU', e);
      await make('CPU'); this.delegate = 'CPU';
    }
  }

  // Load the models without a camera (lets the page warm up while the player
  // reads the menu, and lets tests check the pipeline).
  async preload() {
    this.status = 'loading';
    await this._models();
    if (this.status === 'loading') this.status = 'idle';
  }

  async start(deviceId) {
    this.status = 'loading'; this.error = null;
    try {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
      if (deviceId) video.deviceId = { exact: deviceId };
      else video.facingMode = 'user';
      const [stream] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ video, audio: false }),
        this._models(),
      ]);
      this.stop(true);
      this.stream = stream;
      const v = this.video || (this.video = document.createElement('video'));
      v.muted = true; v.playsInline = true; v.autoplay = true;
      v.srcObject = stream;
      await v.play();
      const track = stream.getVideoTracks()[0];
      this.deviceId = (track.getSettings && track.getSettings().deviceId) || deviceId || null;
      this.deviceLabel = track.label;
      this.running = true; this.status = 'running';
      this._gen = (this._gen || 0) + 1;
      this._schedule(this._gen);
      return true;
    } catch (e) {
      this.status = 'error';
      // say exactly where the block is: macOS ("…by system") or the browser
      this.error = e && e.name === 'NotAllowedError'
        ? (/system/i.test(e.message || '')
          ? 'macOS is blocking the camera for this browser: System Settings → Privacy & Security → Camera → turn on your browser, then restart the browser.'
          : 'The browser blocked the camera for this page: click the camera icon at the right of the address bar (or the site-settings icon left of the URL) → Allow camera → reload.')
        : e && e.name === 'NotReadableError'
          ? 'The camera is in use by another app (FaceTime, Zoom, Photo Booth…). Close it and try again.'
          : e && e.name === 'OverconstrainedError'
            ? 'The saved camera is gone — pick another from the Camera list.'
            : (e && e.message) || String(e);
      console.error('[gesture] start failed', e);
      return false;
    }
  }

  stop(keepModels) {
    this.running = false;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (!keepModels) this.status = 'idle';
  }

  // one loop per start(): a stale callback from a previous stream exits here
  _schedule(gen) {
    if (!this.running || gen !== this._gen) return;
    const v = this.video;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => this._tick(gen));
    else requestAnimationFrame(() => this._tick(gen));
  }

  _tick(gen) {
    if (!this.running || gen !== this._gen) return;
    const v = this.video;
    if (v.readyState >= 2 && v.videoWidth) {
      // MediaPipe needs strictly increasing timestamps per task
      let ts = performance.now();
      if (ts <= this.lastTs) ts = this.lastTs + 1;
      this.lastTs = ts;
      const t0 = performance.now();
      let hands = null, pose = null, face = null;
      try {
        hands = this.hand.detectForVideo(v, ts);
        // Face drives aiming + movement: every frame. Pose (shoulders: hand
        // side + reference frame) moves slowly: every 2nd–3rd frame.
        face = this.face?.detectForVideo(v, ts);
        const every = this.procMs < 24 ? 2 : 3;
        if (this._frameN % every === 0 || !this._lastPose) {
          pose = this.pose.detectForVideo(v, ts);
          this._lastPose = pose && pose.landmarks && pose.landmarks[0] ? pose.landmarks[0] : null;
        }
      } catch (e) { console.warn('[gesture] detect failed', e); }
      let faceRaw = null;
      if (face && face.faceLandmarks && face.faceLandmarks[0]) {
        const bs = {};
        const cats = face.faceBlendshapes && face.faceBlendshapes[0] ? face.faceBlendshapes[0].categories : [];
        for (const c of cats) if (/^eye/.test(c.categoryName)) bs[c.categoryName] = c.score;
        const m = face.facialTransformationMatrixes && face.facialTransformationMatrixes[0];
        faceRaw = { lm: face.faceLandmarks[0], bs, mat: m ? Array.from(m.data) : null };
      }
      this._frameN++;
      if (this._frameN % 15 === 0) this._measureLight(v);
      this.procMs += ((performance.now() - t0) - this.procMs) * 0.1;
      const raw = { t: ts, W: v.videoWidth, H: v.videoHeight, hands: [], pose: this._lastPose || null, face: faceRaw };
      this.raw = { hands: hands && hands.landmarks ? hands.landmarks.length : 0, pose: !!this._lastPose, face: !!faceRaw,
        handScores: hands && hands.handedness ? hands.handedness.map(h => +(h[0] && h[0].score || 0).toFixed(2)) : [],
        ms: +(performance.now() - t0).toFixed(1) };
      if (hands && hands.landmarks) {
        for (let i = 0; i < hands.landmarks.length; i++)
          raw.hands.push({ image: hands.landmarks[i], world: hands.worldLandmarks[i],
                           label: hands.handedness && hands.handedness[i] && hands.handedness[i][0]
                             ? hands.handedness[i][0].categoryName : null });
      }
      this.engine.process(raw);
    }
    this._schedule(gen);
  }

  _measureLight(v) {
    try {
      this._lumaCtx.drawImage(v, 0, 0, 32, 18);
      const d = this._lumaCtx.getImageData(0, 0, 32, 18).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      this.engine.brightness = s / (d.length / 4);
    } catch (e) {}
  }
}

G.Tracker = Tracker;
G.MP_VERSION = MP_VERSION;
window.dispatchEvent(new Event('gesture-tracker-ready'));
