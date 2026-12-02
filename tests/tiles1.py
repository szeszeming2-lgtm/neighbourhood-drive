"""Fallback source test: force vector tiles, load, drive, look."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd')
sample = sys.argv[1] if len(sys.argv) > 1 else 'Suburban California'
b = Browser('http://localhost:8890/')
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
G = "window.__nd.game"
try:
    b.js("localStorage.setItem('nd.settings.v1', JSON.stringify({dataSource: 'tiles'})); location.reload()"); time.sleep(2)
    t0 = time.time()
    st = load_sample(b, sample)
    check('loads from vector tiles', st == 'ready', f'{st} in {time.time()-t0:.1f}s')
    s = json.loads(b.js(f"JSON.stringify({G}.mapStats())"))
    print({k: s[k] for k in ['roadsKm', 'buildings', 'source', 'genTrees', 'coast']})
    n = b.js(f"(() => {{ const net = {G}.world.net; let j = 0; for (const N of net.nodes.values()) if (N.ends.length >= 3) j++; const named = net.edges.filter(e => e.name).length; return {{edges: net.edges.length, junctions: j, named}}; }})()")
    print('graph', n)
    check('road graph has junctions', n['junctions'] > 10, n)
    check('street names attached', n['named'] > n['edges'] * 0.3, n)
    b.shot(f'{OUT}/t_ready.png')
    click_text(b, 'Start driving'); time.sleep(1)
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(4); b.js(f"{G}.input.keys.delete('KeyW')")
    sp = b.js(f"({G}.veh.speed * 3.6).toFixed(1) + ' ' + {G}.hudState().street")
    print('driving', sp)
    check('drives on tile roads', float(sp.split()[0]) > 30, sp)
    b.shot(f'{OUT}/t_drive.png')
    b.js(f"(() => {{ const g = {G}, o = g.veh.origin(); g.debugCam = {{pos: o.clone().add(new o.constructor(-60, 55, 60)), target: o.clone()}}; }})()"); time.sleep(1.5)
    b.shot(f'{OUT}/t_aerial.png')
    errs = [l for l in b.logs if l.startswith('EXC') or l.startswith('error')]
    check('no errors', not errs, errs[:3])
finally:
    print('FAILS:', fails)
    b.close()
