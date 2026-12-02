"""Drive bot: load a sample, accelerate, brake, reverse, steer, handbrake, cameras. Prints a report."""
import sys, time, json, os
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd')
os.makedirs(OUT, exist_ok=True)
URL = os.environ.get('ND_URL', 'http://localhost:8890/?op=http://localhost:8891/')
sample = sys.argv[1] if len(sys.argv) > 1 else 'Suburban California'
b = Browser(URL)
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    t0 = time.time()
    st = load_sample(b, sample)
    check('world loads', st == 'ready', f'{st} in {time.time()-t0:.1f}s')
    if st != 'ready':
        raise SystemExit
    stats = b.js("JSON.stringify(window.__nd.game.mapStats())")
    print('stats', stats)
    b.shot(f'{OUT}/ready.png')
    click_text(b, 'Start driving')
    time.sleep(1.0)
    S = "(() => { const g = window.__nd.game, v = g.veh; return {spd: +(v.speed*3.6).toFixed(1), rpm: Math.round(v.rpm), gear: v.gear, rev: v.reverse, x: +v.pos.x.toFixed(1), z: +v.pos.z.toFixed(1), y: +v.pos.y.toFixed(2), up: +v.up().y.toFixed(3), yaw: +v.heading().toFixed(3), comp: v.wheels.map(w => +w.comp.toFixed(3)), fps: Math.round(g.fps), street: g.hudState().street, traffic: g.traffic.cars.length, peds: g.peds.list.length}; })()"
    s0 = b.js(S); print('start', s0)
    check('car settles upright', s0['up'] > 0.97 and all(c > 0.02 for c in s0['comp']), s0)
    # accelerate 5 s
    b.js("window.__nd.game.input.keys.add('KeyW')")
    samples = []
    for i in range(10):
        time.sleep(0.5); samples.append(b.js(S))
    print('accel', [(s['spd'], s['gear']) for s in samples])
    check('accelerates', samples[-1]['spd'] > 50, samples[-1]['spd'])
    check('gears shift', max(s['gear'] for s in samples) >= 2)
    b.shot(f'{OUT}/drive_chase.png')
    t60 = next((i * 0.5 + 0.5 for i, s in enumerate(samples) if s['spd'] >= 60), None)
    print('0-60 km/h:', t60, 's')
    b.js("window.__nd.game.input.keys.delete('KeyW'); window.__nd.game.input.keys.add('KeyS')")
    v0 = samples[-1]['spd']; bs = []
    for i in range(12):
        time.sleep(0.25); bs.append(b.js(S))
    print('brake', [(x['spd'], x['rev']) for x in bs])
    stop_i = next((i for i, x in enumerate(bs) if abs(x['spd']) < 2), None)
    check('brakes to a stop', stop_i is not None, f'from {v0} km/h in {None if stop_i is None else (stop_i+1)*0.25}s')
    time.sleep(2.0)
    s2 = b.js(S); print('reverse', s2)
    check('reverses when brake held at stop', s2['rev'] and s2['spd'] < -2, s2)
    check('reverse speed limited', s2['spd'] > -40, s2['spd'])
    b.js("window.__nd.game.input.keys.delete('KeyS'); window.__nd.game.input.keys.add('KeyW')")
    time.sleep(4.5)
    b.js("window.__nd.game.input.keys.add('KeyD')")
    y0 = b.js(S)['yaw']
    time.sleep(1.5)
    s3 = b.js(S); print('steer right', s3)
    import math
    dy = (s3['yaw'] - y0 + math.pi) % (2*math.pi) - math.pi
    check('steering right turns right (yaw decreases)', dy < -0.2, dy)
    b.js("window.__nd.game.input.keys.delete('KeyD')")
    for cam in ['cockpit', 'hood', 'far', 'chase']:
        b.js(f"window.__nd.game.setCamera('{cam}')")
        time.sleep(0.8)
        b.shot(f'{OUT}/cam_{cam}.png')
    b.js("window.__nd.game.input.keys.delete('KeyW')")
    time.sleep(1)
    s4 = b.js(S); print('end', s4)
    check('still upright', s4['up'] > 0.9, s4['up'])
    check('traffic spawned', s4['traffic'] > 0, s4['traffic'])
    check('fps ok', s4['fps'] >= 30, s4['fps'])
    perf = b.js("(async () => { const g = window.__nd.game, r = g.renderer; let t = 0, n = 0; const orig = g.render.bind(g); g.render = () => { const a = performance.now(); orig(); t += performance.now() - a; n++; }; await new Promise(res => setTimeout(res, 2000)); g.render = orig; return {msPerRender: +(t / n).toFixed(2), frames: n, calls: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, tex: r.info.memory.textures}; })()")
    print('perf', perf)
    errs = [l for l in b.logs if l.startswith('EXC') or l.startswith('error')]
    check('no JS exceptions', not errs, errs[:5])
finally:
    print('FAILS:', fails)
    b.close()
