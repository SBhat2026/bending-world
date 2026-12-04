"""Static dev server with caching off, plus a local telemetry sink.

Usage: python3 tools/devserver.py [port]   (falls forward to the next free port)

POST /telemetry  {kind:'status'|'snap'|'event', ...}  from src/gesture/telemetry.js
  .telemetry/live.jsonl   every status/event line (rotated at 5 MB)
  .telemetry/latest.json  the most recent status
  .telemetry/latest.jpg   the most recent skeleton-overlaid snapshot
Everything stays on this machine; tools/watchdog.py reads these files.
"""
import base64, http.server, json, os, sys, time

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
os.chdir(ROOT)
TEL = os.path.join(ROOT, '.telemetry')
os.makedirs(TEL, exist_ok=True)
LIVE = os.path.join(TEL, 'live.jsonl')


def _write_atomic(path, data, mode='w'):
    tmp = path + '.tmp'
    with open(tmp, mode) as f:
        f.write(data)
    os.replace(tmp, path)


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        # keep the terminal readable: skip the twice-a-second telemetry posts
        if '/telemetry' not in (args[0] if args else ''):
            super().log_message(fmt, *args)

    def do_POST(self):
        if self.path.split('?')[0] == '/upload':
            # a training recording (raw landmarks only, no video) for offline tuning
            n = int(self.headers.get('Content-Length') or 0)
            if n <= 0 or n > 600_000_000:
                self.send_error(413); return
            data = self.rfile.read(n)
            name = 'rec-' + time.strftime('%Y%m%d-%H%M%S') + '.json'
            _write_atomic(os.path.join(TEL, name), data, 'wb')
            print(f'saved recording {name} ({n / 1e6:.1f} MB)', flush=True)
            self.send_response(200); self.send_header('Content-Type', 'text/plain'); self.end_headers()
            self.wfile.write(name.encode()); return
        if self.path.split('?')[0] != '/telemetry':
            self.send_error(404); return
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 2_000_000:
            self.send_error(413); return
        try:
            msg = json.loads(self.rfile.read(n))
        except Exception:
            self.send_error(400); return
        msg['srvT'] = time.time()
        kind = msg.get('kind')
        if kind == 'snap' and isinstance(msg.get('jpeg'), str):
            try:
                _write_atomic(os.path.join(TEL, 'latest.jpg'),
                              base64.b64decode(msg['jpeg'].split(',')[-1]), 'wb')
            except Exception:
                pass
            msg = {'kind': 'snap', 'srvT': msg['srvT'], 'w': msg.get('w'), 'h': msg.get('h')}
        if kind == 'status':
            _write_atomic(os.path.join(TEL, 'latest.json'), json.dumps(msg))
        try:
            if os.path.exists(LIVE) and os.path.getsize(LIVE) > 5_000_000:
                os.replace(LIVE, LIVE + '.1')
            with open(LIVE, 'a') as f:
                f.write(json.dumps(msg) + '\n')
        except Exception:
            pass
        self.send_response(204)
        self.end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8731
for p in range(port, port + 20):
    try:
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', p), H)
    except OSError:
        print(f'port {p} busy, trying {p + 1}')
        continue
    print(f'Serving bending-world at http://localhost:{p}  (Ctrl+C to stop)', flush=True)
    srv.serve_forever()
    break
