# Aiming & hand-to-screen accuracy — research notes and integration plan

_2026-12-10 · for Bending World (webcam, seated, upper body, MediaPipe hand + pose + face)_

## What the field does (and what it means for us)

| # | Technique | Where it comes from | Status in Bending World today |
|---|-----------|--------------------|-------------------------------|
| 1 | **Body-anchored interaction zone**: map the hand relative to the nearest shoulder and arm length, not to raw camera pixels; the zone may map past the screen edges | Kinect "Physical Interaction Zone" (Microsoft HIG + patents US8659658, US9342160) | Partial: hands are shoulder-relative (`relC`), but aim is a **fixed centre reticle** |
| 2 | **Stable pointing ray**: wrist rays jitter, shoulder rays feel disconnected → origin **between shoulder and wrist**, plus filtering | Ultraleap far-field hand ray; Microsoft (elbow-directed); Meta (filtered PointerPose) | Not used: casts go from the hand toward the centre reticle |
| 3 | **Eye/head-anchored aiming** is the most accurate freehand method in studies; head-based beat hand-based in a 2026 AR study | Mayer et al. (eye-finger raycast), Vila & Teather 2026 | We track the head (face landmarker) for view control only |
| 4 | **Adaptive smoothing** (One Euro) + **reset filters when the hand reappears/teleports**; heavy smoothing = "cursor underwater" | MediaPipe cursor projects, One Euro literature | One Euro on landmarks ✅; no reset-on-teleport in aim, no aim-specific tuning |
| 5 | **Velocity-dependent gain** (pointer acceleration): slow hand = precise, fast hand = big moves; small active region → full screen | Cursor-control projects, HCI transfer-function work | Not used |
| 6 | **Latency compensation**: constant-velocity / Kalman prediction, Δp = v · latency (webcam pipeline ≈ 60–100 ms) | Hand-motion prediction papers, input-latency patents | Not used |
| 7 | **Target assistance**: "magnetic cursor" warps to nearby targets and **slows on them**; users preferred **weak** magnetism + visible cursor/hover state | Mäkelä et al. 2014 (Kinect), Kinect "magnetic buttons" | Not used for enemies/objects |
| 8 | **Discrete triggers from boolean pose state** (with hysteresis), continuous strength only for visuals; **freeze aim at gesture onset** so the firing motion doesn't drag the aim | Meta Interaction SDK (pinch); our own Spider-Man data (shots dragged the reticle) | Pose hysteresis ✅; aim freeze ✗ (centre reticle sidesteps it) |
| 9 | **Per-user offset correction**: fit a correction from a few calibration targets; ~37 % error reduction | Mayer et al. 2015 (polynomial correction); Plaumann (ocular dominance, handedness) | Not used |
| 10 | **Play-space hygiene**: well-lit, player framed, tracking-lost state visible | Nex Playground reviews, MediaPipe low-light notes | Framing/light checks ✅, watchdog ✅ |

## Integration plan

**Phase 1 — quick wins (no design change)**
1. Freeze the aim point at gesture onset (from ~150 ms of history) so punches/flicks don't pull the shot off target.
2. Aim-specific filter: One Euro tuned for the aim signal + reset on re-acquire/teleport (> 0.25 shoulder widths in one frame).
3. 70 ms constant-velocity prediction on the aim point, clamped, switched off below a speed floor (no overshoot when still).
4. Visible tracking state on the reticle: confident / weak / lost.

**Phase 2 — hand-driven aiming (needs your pick, see questions)**
- Option A, **hybrid**: head (already tracked) turns the view coarsely; the right hand moves the reticle within the view (shoulder-anchored zone, velocity gain).
- Option B, **3D hand ray**: ray from the shoulder–wrist midpoint through the palm (Ultraleap recipe) into the world; no reticle-to-screen mapping.
- Option C, keep the **fixed centre reticle** (current) and just add phases 1, 3 and 4.

**Phase 3 — personal aim calibration**: a 9-point "hit the glowing targets" step; fit an affine (then quadratic) correction per user; store with the calibration.

**Phase 4 — target assistance**: weak magnetism toward enemies / destructibles near the reticle, slow-down while hovering, highlight the locked target; strength slider (off / weak / strong).

**Phase 5 — measure it**: an aim-test range (Fitts-style pop-up targets) logging error and time per target into telemetry, so each phase is judged on real numbers, not feel.

## Sources
- MediaPipe cursor smoothing / One Euro: github.com/bilaldev73/Hand-gesture-cursor-control, github.com/harrynoble/Gesture-Cursor, outshorts.in/blog/real-time-hand-tracking
- Magnetic cursor: medien.ifi.lmu.de/pubdb/publications/pub/maekelae2014perdis/maekelae2014perdis.pdf; centigrade.de/en/journal/kinect-revolution-for-user-interfaces-part1
- Kinect PhIZ: learn.microsoft.com/en-us/previous-versions/windows/kinect-1.8/dn188673(v=ieb.10); patents.google.com/patent/US8659658; patents.google.com/patent/US9342160
- Ultraleap far-field ray: docs.ultraleap.com/ultralab/far-field-ray-blog.html
- Meta hand interactions: developers.meta.com/horizon/documentation/unity/unity-handtracking-interactions/; developers.meta.com/vr/design/raycasting_usage/
- Pointing accuracy: medien.ifi.lmu.de/pubdb/publications/pub/mayer2018theeffect/mayer2018theeffect.pdf; medien.informatik.uni-muenchen.de/pubdb/publications/pub/mayer2015modelingdistant/mayer2015modelingdistant.pdf; uni-ulm.de (Plaumann PUC 2017); cs.uwaterloo.ca/~dvogel/gi2026/papers/1023a.pdf
- Latency prediction: cs.cityu.edu.hk/~rynson/papers/tvcg08.pdf; ece.uvic.ca/~bctill/papers/mocap/Miners_2001.pdf
- Camera motion games: cgmagonline.com/review/hardware/nex-playground-console/; ubisoft.com (Just Dance camera controller)
