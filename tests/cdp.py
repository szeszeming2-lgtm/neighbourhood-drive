"""Tiny Chrome DevTools driver for headless play-testing (real GPU via Metal by default)."""
import json, subprocess, time, urllib.request, base64, tempfile, itertools
from websockets.sync.client import connect
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

class Browser:
    def __init__(self, url, port=9471, w=1280, h=720, gpu=True, mobile=False, dpr=1):
        self.tmp = tempfile.mkdtemp(prefix='ndchrome')
        flags = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] if gpu else ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
        self.proc = subprocess.Popen([CHROME, '--headless=new', f'--remote-debugging-port={port}', *flags,
            f'--window-size={w},{h}', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
            f'--user-data-dir={self.tmp}', 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json')); break
            except Exception: time.sleep(.1)
        page = [t for t in tabs if t['type'] == 'page'][0]
        self.ws = connect(page['webSocketDebuggerUrl'], max_size=2**28)
        self.ids = itertools.count(1); self.logs = []
        for m in ['Page.enable', 'Runtime.enable', 'Network.enable']: self.call(m)
        self.call('Network.setCacheDisabled', cacheDisabled=True)
        self.call('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=dpr, mobile=mobile)
        if mobile:
            self.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
            self.call('Emulation.setEmitTouchEventsForMouse', enabled=True)
        self.call('Page.navigate', url=url)
        time.sleep(1.0)
    def call(self, method, **params):
        i = next(self.ids); self.ws.send(json.dumps({'id': i, 'method': method, 'params': params}))
        while True:
            m = json.loads(self.ws.recv())
            if m.get('method') == 'Runtime.consoleAPICalled':
                a = m['params']['args']; self.logs.append(m['params']['type'] + ': ' + ' '.join(str(x.get('value', x.get('description', ''))) for x in a))
            elif m.get('method') == 'Runtime.exceptionThrown':
                d = m['params']['exceptionDetails']; self.logs.append('EXC: ' + str(d.get('exception', {}).get('description', d.get('text'))))
            if m.get('id') == i:
                if 'error' in m: raise RuntimeError(m['error'])
                return m.get('result', {})
    def js(self, expr):
        r = self.call('Runtime.evaluate', expression=expr, returnByValue=True, awaitPromise=True)
        if 'exceptionDetails' in r: raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description', str(r['exceptionDetails'])))
        return r['result'].get('value')
    def wait(self, expr, timeout=90, step=0.25):
        t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                v = self.js(expr)
                if v: return v
            except Exception:
                pass
            time.sleep(step)
        return None
    def shot(self, path):
        d = self.call('Page.captureScreenshot', format='png')['data']; open(path, 'wb').write(base64.b64decode(d))
    def touch(self, typ, points):
        self.call('Input.dispatchTouchEvent', type=typ, touchPoints=[{'x': x, 'y': y, 'id': i} for i, (x, y) in points])
    def close(self):
        try: self.ws.close()
        except Exception: pass
        self.proc.kill()

def click_text(b, text):
    return b.js(f"(() => {{ const el = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === {json.dumps(text)} || x.textContent.includes({json.dumps(text)})); if (el) {{ el.click(); return true; }} return false; }})()")

def load_sample(b, sample='Suburban California', timeout=120):
    b.wait("[...document.querySelectorAll('button')].some(x => x.textContent.includes('Suburban'))", 30)
    click_text(b, sample)
    ok = b.wait("document.querySelector('.ready') ? 'ready' : document.querySelector('.ld-card.err') ? 'error:' + document.querySelector('.ld-card.err').innerText : ''", timeout)
    return ok
