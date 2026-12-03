"""Earth view: fly up to the globe (free satellite globe, no key), move, zoom, search, pick, fly home, drive somewhere new."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9476)))
G = "window.__nd.game"
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
def mouse(typ, x, y, **kw):
    b.call('Input.dispatchMouseEvent', type=typ, x=x, y=y, button='left', **kw)
def centre_px():
    return b.js(f"(() => {{ const g = {G}; g.render(); const gl = g.renderer.getContext(); const a = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); return [...a]; }})()")
ES = f"(() => {{ const e = {G}.earth; return e ? {{ active: e.active, lat: +e.lat.toFixed(4), lon: +e.lon.toFixed(4), h: Math.round(e.h), tiles: e.src && e.src.tilesLoaded, src: e.source, pick: e.pick && {{ lat: +e.pick.lat.toFixed(4), lon: +e.pick.lon.toFixed(4), name: e.pick.place && e.pick.place.main, loading: e.pick.loading }} }} : null; }})()"
try:
    print(load_sample(b, 'Suburban California'))
    click_text(b, 'Start driving'); time.sleep(1.5)
    check('Earth button on the HUD', b.js("!!document.querySelector('[aria-label=\"Earth view\"]')"))
    # G key opens it
    b.call('Input.dispatchKeyEvent', type='keyDown', code='KeyG', key='g')
    b.call('Input.dispatchKeyEvent', type='keyUp', code='KeyG', key='g')
    ok = b.wait(f"{G}.earth && {G}.earth.active", 20)
    check('G opens Earth view', bool(ok))
    check('Earth panel shown, HUD hidden', b.js("!!document.querySelector('.earth-ui') && !document.querySelector('.speedo')"))
    time.sleep(4.5)
    st = b.js(ES); print('globe', st)
    check('flies up to see the whole planet', st and st['h'] > 5e6, st and st['h'])
    check('free satellite globe used (no key)', st and st['src'] == 'globe', st and st['src'])
    b.wait(f"{G}.earth.src.tilesLoaded > 4", 20)
    st = b.js(ES)
    check('globe imagery tiles load', st['tiles'] > 4, st['tiles'])
    time.sleep(1.5)
    b.shot(f'{OUT}/earth_globe.png')
    px = centre_px()
    check('globe drawn in the middle of the screen', not (px[0] < 12 and px[1] < 14 and px[2] < 24), px)
    alt = b.js("document.querySelector('.earth-title small').textContent")
    check('altitude readout follows the camera', alt and 'km' in alt and int(alt.split()[0].replace(',', '')) > 5000, alt)
    # drag to move
    lat0, lon0 = st['lat'], st['lon']
    mouse('mousePressed', 640, 360, clickCount=1, buttons=1)
    for i in range(1, 11): mouse('mouseMoved', 640 - i * 20, 360, buttons=1)
    mouse('mouseReleased', 440, 360, clickCount=1)
    st = b.js(ES)
    check('dragging moves around the globe', abs(st['lon'] - lon0) > 5, (lon0, st['lon']))
    check('a drag is not a pick', st['pick'] is None, st['pick'])
    # wheel zoom
    h0 = st['h']
    for _ in range(4): b.call('Input.dispatchMouseEvent', type='mouseWheel', x=640, y=360, deltaX=0, deltaY=-400)
    time.sleep(0.3)
    st = b.js(ES)
    check('scrolling zooms in', st['h'] < h0 * 0.5, (h0, st['h']))
    # search
    b.js("(() => { const el = document.querySelector('.earth-search input'); el.focus(); })()")
    b.call('Input.insertText', text='Eiffel Tower, Paris')
    b.wait("document.querySelectorAll('.earth-sugg button').length > 0", 15)
    b.js("document.querySelector('.earth-sugg button').click()")
    time.sleep(4.5)
    st = b.js(ES); print('paris', st)
    check('search flies to the place', abs(st['lat'] - 48.858) < 0.05 and abs(st['lon'] - 2.294) < 0.05 and st['h'] < 3000, st)
    check('searched place is marked with a card', st['pick'] is not None and b.js("!!document.querySelector('.earth-card')"))
    b.wait(f"{G}.earth.src.tilesLoaded > 40", 15); time.sleep(2)
    b.shot(f'{OUT}/earth_paris.png')
    # click to pick
    mouse('mousePressed', 640, 300, clickCount=1, buttons=1)
    mouse('mouseReleased', 640, 300, clickCount=1)
    time.sleep(0.3)
    st = b.js(ES); print('pick', st['pick'])
    check('click picks a spot near the view', st['pick'] is not None and abs(st['pick']['lat'] - 48.858) < 0.08 and abs(st['pick']['lon'] - 2.294) < 0.08, st['pick'])
    b.wait(f"{G}.earth.pick && !{G}.earth.pick.loading", 15)
    name = b.js("document.querySelector('.ec-name').textContent")
    check('picked spot gets a real place name', name and 'Finding' not in name, name)
    # back to the car
    click_text(b, 'Back to my car')
    closed = b.wait(f"!{G}.earth && !!document.querySelector('.speedo')", 15)
    check('Back to my car returns to driving', bool(closed))
    time.sleep(0.8)
    cam = b.js(f"(() => {{ const g = {G}; return {{ far: g.camera.far, near: g.camera.near, fog: !!g.scene.fog, world: g.world.group.visible, earthUi: !!document.querySelector('.earth-ui') }}; }})()")
    check('camera, fog and world restored', cam['far'] < 40000 and cam['near'] < 1 and cam['fog'] and cam['world'] and not cam['earthUi'], cam)
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(3.5); b.js(f"{G}.input.keys.delete('KeyW')")
    spd = b.js(f"{G}.veh.speed * 3.6")
    check('car drives again after Earth view', spd > 20, round(spd, 1))
    b.shot(f'{OUT}/earth_back.png')
    # drive somewhere new
    b.js("document.querySelector('[aria-label=\"Earth view\"]').click()")
    b.wait(f"{G}.earth && {G}.earth.active", 20); time.sleep(1)
    b.js("(() => { const el = document.querySelector('.earth-search input'); el.focus(); })()")
    b.call('Input.insertText', text='Notting Hill, London')
    b.wait("document.querySelectorAll('.earth-sugg button').length > 0", 15)
    b.js("document.querySelector('.earth-sugg button').click()")
    time.sleep(1)
    click_text(b, 'Drive here')
    ok = b.wait("document.querySelector('.ready') ? 'ready' : document.querySelector('.ld-card.err') ? 'error' : ''", 150)
    title = b.js("(document.querySelector('.ready h1, .ready h2') || {}).textContent")
    print('drive here ->', ok, title)
    check('Drive here loads the new place', ok == 'ready' and title and 'Notting' in title, (ok, title))
    errs = [l for l in b.logs if l.startswith('EXC') or 'Shader Error' in l]
    check('no exceptions', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
