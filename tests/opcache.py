"""Test-only caching proxy for Overpass so bot runs don't re-download map data."""
import hashlib, http.server, os, subprocess, sys
CACHE = os.path.join(os.path.dirname(__file__), '.opcache')
UPSTREAM = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
UA = 'Mozilla/5.0 (Macintosh) neighbourhood-drive-tests'
class H(http.server.BaseHTTPRequestHandler):
    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        key = hashlib.sha1(body).hexdigest()
        f = os.path.join(CACHE, key + '.json')
        data = None
        if os.path.exists(f):
            data = open(f, 'rb').read()
        else:
            for ep in UPSTREAM:
                try:
                    r = subprocess.run(['curl', '-s', '--max-time', '100', '-A', UA, '-H', 'Referer: http://localhost/', '--data-binary', '@-', ep], input=body, capture_output=True)
                    d = r.stdout
                    if b'"elements"' in d[:3000]:
                        data = d; open(f, 'wb').write(d); break
                    sys.stderr.write(f'{ep}: bad response {d[:120]!r}\n')
                except Exception as e:
                    sys.stderr.write(f'{ep}: {e}\n')
        if data is None:
            self.send_response(502); self.cors(); self.end_headers(); return
        self.send_response(200); self.cors()
        self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers()
        self.wfile.write(data)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8891), H).serve_forever()
