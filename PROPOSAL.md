# Bending World — proposal (v1, for confirmation)

Webcam-controlled, first-person elemental bending in an endless, destructible,
procedurally generated toon world. Seated, upper body only, MacBook / Continuity camera.

Reliability key: ✅ reliable on a laptop cam · ⚠️ works, needs care / practice · ⚠️⚠️ hard to tell apart

---

## a. Fire — 20 moves (assumes Fire is first; see b)

| # | Move | Hand shape / motion | Effect | Read |
|---|------|--------------------|--------|------|
| 1 | **Fire Jab** | fist, fast punch forward (1 hand) | quick fireball | ✅ |
| 2 | **Charged Blast** | fist pulled back to chest, hold ~0.6 s (hand glows), then punch | big explosive fireball, knocks walls apart | ✅ |
| 3 | **Twin Strike** | both fists punch together | two fireballs that merge into one heavy blast | ✅ |
| 4 | **Flame Whip** | open palm, fast sideways wave/sweep | long whip traced along your hand's path, smacks objects aside | ✅ |
| 5 | **Fire Shield** | open palm facing screen, held still | flaming disc blocks projectiles/heat | ✅ |
| 6 | **Palm Burst** | open palm *pushed* fast (vs held = shield) | short cone blast, big knockback | ✅ |
| 7 | **Flamethrower** | both palms forward, heels of hands together, held | continuous stream, sets things burning | ✅ |
| 8 | **Fire Wall** | both palms DOWN, sweep hands apart horizontally | wall of flame erupts across the ground | ✅ |
| 9 | **Eruption** | fist, fast upward uppercut | fire pillar bursts from ground at aim point, launches stuff up | ✅ |
| 10 | **Nova Slam** | both fists raised, slam down fast | 360° ring shockwave around you | ✅ |
| 11 | **Meteor** | both palms UP raised high, hold (grows overhead) → throw both forward | giant slow meteor, huge crater | ✅ |
| 12 | **Fire Vortex** | index pointing, draw 1½ circles | fire tornado at aim point, sucks in debris | ✅ |
| 13 | **Drill Shot** | fist forward, quick wrist ROLL (twist ~90°) | corkscrew bolt that bores through several walls | ⚠️ |
| 14 | **Flame Darts** | **index**–thumb pinch, then flick fingers open | fan of 5 small homing darts | ✅ |
| 15 | **Spark Mine** | **middle**–thumb pinch (finger snap) | spark sticks where you aim, detonates after 1 s | ⚠️ |
| 16 | **Fire Disc** | **ring**–thumb pinch, flick sideways | spinning boomerang disc, cuts through trees | ⚠️⚠️ |
| 17 | **Ignite** | **pinky**–thumb pinch | sets aimed object smouldering → fire spreads | ⚠️⚠️ |
| 18 | **Lightning** | both hands two-finger pose, pull apart (charge) → one hand two-finger stab forward | chain lightning arcs between enemies | ⚠️ |
| 19 | **Jet Jump** | both fists pointing down, thrust down | fire-jet launch upward; keep holding = hover/glide | ✅ |
| 20 | **Smother** | both palms down, press slowly down | puts out all fires near you (utility) | ✅ |

Hard-to-separate pairs on a laptop cam:
- ring vs pinky pinch (16 vs 17) — fingers occlude each other; plan = finger-specific pinch distance + a 3-frame hold, practice step in tutorial. Fallback: merge into one "ring/pinky pinch".
- middle vs index pinch (14 vs 15) — OK when palm faces camera, worse edge-on.
- wrist roll (13) is computed from palm normal; fine if hand is in view, fails when fist edge-on.
- shield (held) vs palm burst (pushed) — split by push speed, reliable.

Aiming: camera centre + hand offset, soft aim-assist cone toward enemies/targets.

## b. Which element first?
Answers conflicted ("Water deep first" vs "First element: Fire"). Read as: one element deep, = **Fire**. Confirm below.

## c. Element switch (anytime)
**Prayer hands** (palms together at chest, hold 0.4 s) → element ring appears; tilt joined hands left/right to pick, pull hands apart to confirm. Unbuilt elements show locked for now.

## d. Locomotion + view, hand roles
- **Lean toward screen** = walk, more = run (≈2× more sensitive than the Spider-Man game: starts at ~5% vs 12% shoulder-width change, calibrated from your neutral sit). **Lean back** = step back. **Lean left/right** = strafe.
- **Look** (one hand, eyes stay on screen): **left hand 🤙 (thumb + pinky out)** = joystick — while held, hand left/right of its start point = turn rate, up/down = look up/down. Drop the pose → view stops. 🤙 isn't used by any move.
- Both hands otherwise free to bend; any move works with either hand.
- Jump = Jet Jump (move 19). Auto step-up over small ledges.

## e. Physics
- **Rapier** (rapier3d-compat WASM, CDN) — 5–10× faster than cannon-es, solid stacking, built-in sleeping + CCD.
- Budget: ~150 awake dynamic bodies, ~2000 sleeping/fixed. Fixed 60 Hz step (drops to 30 Hz + interpolation if fps sags).
- Houses = pre-fractured block sets (walls, beams, roof tiles) held fixed until hit, then released as debris. Trees snap at the trunk and fall. Old debris fades after ~30 s / when over cap.
- Terrain = heightfield collider per chunk. Water = visual + drag/buoyancy-lite; fire hitting water → steam.
- FPS budget (M-series MBP): MediaPipe ~15–20 ms/frame at 30 Hz on the GPU; target game 50–60 fps: physics ≤ 4 ms, render ≤ 8 ms. Auto quality tiers (shadows, draw distance, debris cap) keyed off measured fps.

## f. World, enemies, art
- **World**: 48 m chunks streamed around you (5×5 loaded, fog hides the edge). New random seed each session (shown on HUD, `?seed=` replays one). Noise terrain: hills, plateaus, carved rivers, lakes in basins, forests, villages (tile-roof houses, fences, carts, watchtowers). Destruction persists per chunk while the session lasts.
- **Enemies/creatures** (all original designs): stone golems (shatter into physics chunks), packs of fox-wolf spirit beasts (fast, flank you), bandit camps with rock-throwers (block with Shield). Spawn per chunk; difficulty rises with distance from start. Player health + regen; sandbox — no game over, you respawn.
- **Art**: toon — cel ramp + ink outlines (reused `stylize.js`), painted gradient sky, warm saturated palette, chunky low-poly shapes, stylised fire (additive cartoon flame sprites + embers), smoke puffs. First-person 3D hands mirroring yours, glowing with the current element.
- **Data-driven moves**: each move = `{id, element, detector, effect, cooldown}` in a table so later elements — and a wizard class — plug in without touching the engine.

## Reused from gesture-heroes (copied)
core.js (+ new: per-finger pinch distances, wrist roll + rate, palm-direction classes, circle detector, two-hand distance/relative motion, 🤙 + thumb pose), tracker.mjs, calibrate.js (new practice steps per move), hud.js, hands3d.js, sim.js, telemetry.js + devserver/watchdog, postfx.js + stylize.js, three r147.

---
## ✅ Confirmed (2026-12-03)
- First element: **Fire**, all 20 moves.
- Look: **either hand 🤙** joystick (the other hand keeps bending).
- Physics: **balanced** — Rapier, ~150 awake bodies; prayer hands → element ring.

## v2 (2026-12-03) — movement, recognition, air, world
- **Personal training (~8 min):** head range → 9-point + 13-point gaze calibration (ridge model, checked) → 9 hand shapes ×2 (kNN on 31 rotation-invariant features, held-out accuracy) → 20 gestures × 4 reps → idle → replay-tuned per-gesture sensitivity → report + "redo weak gestures". Retrain moves alone from the menu.
- **Locomotion:** head only. Lean in = walk (more = run), sit back = back up, lean sideways = strafe, turn head past a dead zone = keep turning. Neutral re-seeds each session and drifts slowly while still.
- **Aim:** eyes pick the area (trained gaze), nose fine-tunes inside a small arc; magnetism to people/objects.
- **Gestures shared across elements:** 20 element-agnostic detectors; each element maps them to its own spells.
- **Air:** 20 moves (air punch, cannon, gale, blade slice, barrier, shove, stream, wind wall, updraft, shockwave, pressure burst, tornado, spiral, wind darts, vacuum, boomerang, lift & throw, sky hammer, air jump/glide, calm).
- **No enemies:** only townspeople — they stroll, chat, watch you, scatter when you bend, get knocked over (never hurt) and get back up.
- **Look:** storybook/painterly — no ink lines, soft light ramp, smooth hills, wind-swept instanced grass with flower patches, timber-frame cottages with red roofs, destructible stone watchtowers with waving flags, big soft clouds, airy grade + glow.
