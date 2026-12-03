"""Watchdog for the live tracking feed (.telemetry/live.jsonl).

Prints one line when a problem starts (FLAG) and one when it clears (OK), so it
can run under a monitor without flooding. Usage: python3 -u tools/watchdog.py
"""
import json, os, sys, time

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
LIVE = os.path.join(ROOT, '.telemetry', 'live.jsonl')

active = {}      # rule -> detail currently flagged
since = {}       # rule -> time the condition first held
last_status_t = None
connected = False
last_ct = None
focus_id = None     # the page that has a camera source; others are ignored
focus_t = 0
ct_stuck_since = None


def emit(s):
    print(time.strftime('%H:%M:%S ') + s, flush=True)


def cond(rule, holds, detail, after=0.0, now=None):
    """Raise `rule` once its condition has held for `after` seconds; clear when it stops."""
    now = now or time.time()
    if holds:
        since.setdefault(rule, now)
        if rule not in active and now - since[rule] >= after:
            active[rule] = detail
            emit(f'FLAG {rule}: {detail}')
    else:
        since.pop(rule, None)
        if rule in active:
            emit(f'OK   {rule} cleared')
            del active[rule]


def check(s):
    global last_ct, ct_stuck_since
    now = s.get('srvT', time.time())
    src = s.get('src') or {}
    eng = s.get('eng') or {}
    cal = s.get('cal') or {}
    running = src.get('status') == 'running'
    video = src.get('video') or {}
    raw = src.get('raw') or {}
    hands = (eng.get('hands') or {})
    cond('tracker-error', src.get('status') == 'error', f"{src.get('error')}", 0, now)
    cond('models-loading', src.get('status') == 'loading', 'tracker stuck loading models/camera > 25 s', 25, now)
    cond('camera-no-frames', running and (not video or not video.get('w') or (video.get('rs') or 0) < 2),
         f"video element has no frames (readyState {video.get('rs')}, {video.get('w')}x{video.get('h')})", 3, now)
    cond('camera-track-ended', running and src.get('trackState') == 'ended',
         'camera track ended (unplugged, or another app took the camera)', 0, now)
    cond('camera-muted', running and src.get('muted') is True,
         'camera track muted — macOS/another app is blocking frames', 3, now)
    # video clock frozen while "running"
    ct = video.get('ct')
    if running and ct is not None:
        if ct == last_ct:
            ct_stuck_since = ct_stuck_since or now
        else:
            ct_stuck_since = None
        last_ct = ct
    cond('video-frozen', running and ct_stuck_since is not None and now - ct_stuck_since > 3,
         'video currentTime not advancing — camera stalled', 0, now)
    age = eng.get('ageMs')
    cond('engine-stale', running and age is not None and age > 1500,
         f'no processed frame for {age} ms (tab throttled or detector hung)', 3, now)
    cond('tab-hidden', running and s.get('visible') is False,
         'tab is hidden — the browser throttles tracking; bring it to the front', 3, now)
    fps = eng.get('fps') or 0
    cond('low-fps', running and 0 < fps < 12, f'tracking at {fps} fps', 5, now)
    cond('slow-detect', running and (src.get('procMs') or 0) > 45,
         f"detection {src.get('procMs')} ms/frame on {src.get('delegate')}", 5, now)
    b = eng.get('brightness')
    cond('too-dark', running and b is not None and b < 45, f'frame brightness {b}/255 — add light', 5, now)
    cond('cpu-delegate', running and src.get('delegate') == 'CPU',
         'MediaPipe fell back to CPU (GPU delegate failed) — expect low fps', 0, now)
    cond('no-body', running and raw and raw.get('pose') is False,
         'pose model sees nobody — head/shoulders out of frame or camera blocked', 4, now)
    cond('no-hands', running and raw and raw.get('pose') and raw.get('hands') == 0,
         'pose sees you but the hand model finds 0 hands — hands out of frame, too dark/blurred, or palms edge-on', 5, now)
    cond('hands-dropped', running and (raw.get('hands') or 0) > 0 and not (hands.get('L') or hands.get('R')),
         f"detector found {raw.get('hands')} hand(s) but the engine kept none (side assignment bug)", 2, now)
    for side in ('L', 'R'):
        h = hands.get(side)
        cond(f'pose-stuck-{side}', bool(h) and h.get('pose') == 'other',
             f"{side} hand stuck as 'other' (ext {h.get('ext') if h else ''}) — recalibrate open/fist", 8, now)
    if cal:
        cond('calibration-stuck', cal.get('prog', 0) < 0.95 and cal.get('step') not in (None, 'done'),
             f"stuck on '{cal.get('step')}' — {cal.get('msg') or 'no progress'}", 30, now)
        # a new step resets the clock
        if active.get('calibration-stuck') and cal.get('step') not in active['calibration-stuck']:
            cond('calibration-stuck', False, '', 0, now)
    else:
        cond('calibration-stuck', False, '', 0, now)


def main():
    global last_status_t, connected
    last_src_status = None
    while not os.path.exists(LIVE):
        time.sleep(0.5)
    f = open(LIVE)
    f.seek(0, os.SEEK_END)
    ino = os.fstat(f.fileno()).st_ino
    emit('watchdog armed — waiting for the page to report')
    while True:
        line = f.readline()
        if not line:
            # rotated?
            try:
                if os.stat(LIVE).st_ino != ino:
                    f = open(LIVE); ino = os.fstat(f.fileno()).st_ino; continue
            except FileNotFoundError:
                pass
            # model loading blocks the page's main thread for several seconds
            grace = 20 if last_src_status == 'loading' else 8
            if connected and last_status_t and time.time() - last_status_t > grace:
                connected = False
                emit(f'FLAG feed-lost: page stopped reporting for {grace} s (tab closed, reloaded or throttled)')
            time.sleep(0.3)
            continue
        try:
            s = json.loads(line)
        except Exception:
            continue
        k = s.get('kind')
        if k == 'event':
            if s.get('type') in ('jserror', 'console'):
                emit(f"FLAG {s.get('type')}: {s.get('msg')} {s.get('src') or ''}".rstrip())
            elif s.get('type') == 'calibration':
                emit(f"INFO calibration {s.get('result')}")
            continue
        if k != 'status':
            continue
        # several tabs may report; follow the one that owns a camera source
        global focus_id, focus_t
        has_src = bool(s.get('src'))
        if has_src or focus_id is None or time.time() - focus_t > 3:
            # follow a page with a camera at once; any page once the old one is gone
            if s.get('id') != focus_id:
                focus_id = s.get('id'); connected = False
            focus_t = time.time()
        if focus_id is not None and s.get('id') != focus_id:
            continue
        last_status_t = time.time()
        last_src_status = (s.get('src') or {}).get('status')
        if not connected:
            connected = True
            src = s.get('src') or {}
            emit(f"INFO feed connected: {s.get('page')} · " + (f"camera {src.get('label')} · {src.get('status')}" if src else 'no camera started yet')
                 + ('' if s.get('visible', True) else ' · tab in background'))
        check(s)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
