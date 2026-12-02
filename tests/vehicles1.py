"""Every vehicle: cars, van, bus, motorbike drive; helicopter climbs/flies/descends; boat launches on water."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd')
sample = sys.argv[1] if len(sys.argv) > 1 else 'Suburban California'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9471)))
G = "window.__nd.game"
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
S = f"(() => {{ const g = {G}, v = g.veh; return {{kind: g.kind, spd: +(v.speed*3.6).toFixed(1), up: +v.up().y.toFixed(3), alt: v.alt !== undefined ? +v.alt.toFixed(1) : null, y: +v.pos.y.toFixed(2), nan: !isFinite(v.pos.x + v.pos.y + v.pos.z), street: g.hudState().street, gear: g.gearLabel()}}; }})()"
def keys(add=(), rm=()):
    b.js(f"(() => {{ const k = {G}.input.keys; {''.join(f'k.add({json.dumps(x)});' for x in add)} {''.join(f'k.delete({json.dumps(x)});' for x in rm)} }})()")
try:
    print(load_sample(b, sample))
    click_text(b, 'Start driving'); time.sleep(1)
    for key, minspd in [('sports', 60), ('van', 30), ('bus', 15), ('moto', 40), ('hatch', 35)]:
        ok = b.js(f"{G}.setVehicle('{key}')")
        b.js(f"{G}.resetCar()"); time.sleep(0.8)
        keys(['KeyW']); time.sleep(4); st = b.js(S); keys(rm=['KeyW'])
        b.shot(f'{OUT}/v_{key}.png')
        check(f'{key} drives', ok and st['spd'] > minspd and not st['nan'], st)
        check(f'{key} upright', st['up'] > 0.85, st['up'])
        keys(['KeyS']); time.sleep(2.5); keys(rm=['KeyS'])
    # helicopter
    check('switch to helicopter', b.js(f"{G}.setVehicle('heli')"))
    time.sleep(0.5)
    keys(['Space']); time.sleep(5); st = b.js(S); keys(rm=['Space'])
    print('heli climb', st)
    check('helicopter climbs', st['alt'] is not None and st['alt'] > 18, st)
    keys(['KeyW']); time.sleep(4); st2 = b.js(S); keys(rm=['KeyW'])
    print('heli forward', st2)
    check('helicopter flies forward', st2['spd'] > 20, st2['spd'])
    b.js(f"{G}.setCamera('chase')"); time.sleep(0.5); b.shot(f'{OUT}/v_heli.png')
    keys(['KeyD']); y0 = b.js(f"{G}.veh.heading()"); time.sleep(1.5); y1 = b.js(f"{G}.veh.heading()"); keys(rm=['KeyD'])
    check('helicopter turns right', (y1 - y0 + 3.1416) % 6.2832 - 3.1416 < -0.3, round(y1 - y0, 2))
    keys(['KeyQ']); time.sleep(9); st3 = b.js(S); keys(rm=['KeyQ'])
    print('heli descend', st3)
    check('helicopter descends/lands', st3['alt'] < st['alt'] - 8, st3)
    # boat
    okb = b.js(f"{G}.setVehicle('boat')")
    toast = b.js(f"{G}.hudState().toast")
    print('boat switch', okb, toast)
    if okb:
        time.sleep(0.5)
        lvl = b.js(f"(() => {{ const o = {G}.veh.origin(); return {G}.world.waterLevelAt(o.x, o.z); }})()")
        print('boat at', b.js(f"(() => {{ const o = {G}.veh.origin(); return [Math.round(o.x), Math.round(o.z)]; }})()"))
        check('boat placed on water', lvl is not None, lvl)
        keys(['KeyW']); time.sleep(4); st = b.js(S); keys(rm=['KeyW'])
        print('boat', st)
        check('boat moves', st['spd'] > 8 and not st['nan'], st)
        b.shot(f'{OUT}/v_boat.png')
    else:
        check('no-water message shown', bool(toast) and 'lake' in toast.lower(), toast)
    errs = [l for l in b.logs if l.startswith('EXC') or l.startswith('error')]
    check('no errors', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
