"""World test: left-hand traffic, full map teleport, streaming, data view, search, exit/re-enter, errors."""
import sys, os, time, json, math
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
b = Browser('http://localhost:8890/?op=http://localhost:8891/')
fails = []
G = "window.__nd.game"
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    st = load_sample(b, 'London terraces')
    check('London loads', st == 'ready', st)
    print('stats', b.js(f"JSON.stringify({G}.mapStats())")[:300])
    click_text(b, 'Start driving'); time.sleep(1.5)
    side = b.js(f"""(() => {{ const g = {G}, v = g.veh, o = v.origin(); const ne = g.world.net.nearestEdge(o.x, o.z, 30); const f = g.world.net.frameAt(ne.e, ne.s);
      const fx = Math.sin(v.heading()), fz = Math.cos(v.heading()); const dirSign = Math.sign(fx * f.tx + fz * f.tz);
      // lateral offset relative to travel direction: + = right of centre
      const rx = -f.tz * dirSign, rz = f.tx * dirSign; return {{lh: g.world.rules.leftHand, oneway: !!ne.e.oneway, off: +((o.x - f.x) * rx + (o.z - f.z) * rz).toFixed(2), units: g.world.units, street: g.hudState().street}}; }})()""")
    print('spawn', side)
    check('UK: drives on the left (or centre lane of a one-way)', side['lh'] and (side['off'] < -0.3 or side['oneway']), side)
    check('UK: mph units', side['units'] == 'mph')
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(6); b.js(f"{G}.input.keys.delete('KeyW')")
    tr = b.js(f"""(() => {{ const g = {G}; let left = 0, right = 0; for (const c of g.traffic.cars) {{ if (c.turn || c.e.oneway) continue; const off = g.world.net.laneOffset(c.e, c.dir, c.k); const s = off * c.dir; if (s < 0) left++; else right++; }} return {{left, right, n: g.traffic.cars.length}}; }})()""")
    print('traffic sides', tr)
    check('UK traffic keeps left on two-way roads', tr['left'] > 0 and tr['right'] == 0, tr)
    b.shot(f'{OUT}/w_london.png')
    # full map via M key
    b.call('Input.dispatchKeyEvent', type='keyDown', code='KeyM', key='m'); b.call('Input.dispatchKeyEvent', type='keyUp', code='KeyM', key='m')
    time.sleep(1)
    check('M opens full map', b.js("!!document.querySelector('.fullmap')"))
    b.shot(f'{OUT}/w_map.png')
    # tap ~200px right of centre, then Drive here
    r = b.js("(() => { const r = document.querySelector('.fullmap canvas').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()")
    p0 = b.js(f"(() => {{ const o = {G}.veh.origin(); return [o.x, o.z]; }})()")
    for t in ['mousePressed', 'mouseReleased']:
        b.call('Input.dispatchMouseEvent', type=t, x=r[0] + 220, y=r[1] - 40, button='left', clickCount=1)
    time.sleep(0.5)
    click_text(b, 'Drive here'); time.sleep(1.2)
    p1 = b.js(f"(() => {{ const o = {G}.veh.origin(); return [o.x, o.z]; }})()")
    d = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    check('Drive here teleports onto a road', d > 150 and not b.js("!!document.querySelector('.fullmap')"), round(d))
    # streaming: teleport far east beyond the initial area
    t0 = b.js(f"[...{G}.world.tiles.values()].filter(t => t.built).length")
    b.js(f"{G}.teleport(1250, 0)"); time.sleep(1)
    ok = b.wait(f"[...{G}.world.tiles.values()].filter(t => t.built && t.ix >= 2).length >= 3", 150)
    t1 = b.js(f"JSON.stringify([...{G}.world.tiles.values()].filter(t => t.built).map(t => t.key))")
    check('new areas stream in while driving', bool(ok), f'{t0} -> {t1}')
    time.sleep(2)
    b.js(f"{G}.teleport(1250, 0)"); time.sleep(1.5)
    b.shot(f'{OUT}/w_streamed.png')
    st2 = b.js(f"{G}.hudState().street")
    check('car on a street in the streamed area', st2 and st2 != 'Off road', st2)
    # data view
    b.js(f"{G}.setDataView(true)"); time.sleep(1)
    check('data view legend shown', b.js("!!document.querySelector('.legend')"))
    b.shot(f'{OUT}/w_dataview.png')
    b.js(f"{G}.setDataView(false)"); time.sleep(0.5)
    # pause menu tabs render
    b.js("document.querySelector('[aria-label=\"Pause\"]').click()"); time.sleep(0.5)
    for tab in ['Vehicle', 'World', 'Graphics', 'Map data']:
        click_text(b, tab); time.sleep(0.4)
    b.shot(f'{OUT}/w_mapdata.png')
    click_text(b, 'Vehicle'); time.sleep(0.3)
    click_text(b, 'Pickup Truck'); time.sleep(0.8)
    check('vehicle swap in-game', b.js(f"{G}.vKey") == 'pickup')
    click_text(b, 'Exit to menu'); time.sleep(1.5)
    check('exit returns to menu', b.js("!!document.querySelector('.home') && !window.__nd.game?.disposed === false || !!document.querySelector('.home')"))
    # typed search with autocomplete
    b.js("(() => { const i = document.querySelector('.search input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Bondi Beach, Sydney'); i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); })()")
    sug = b.wait("document.querySelectorAll('.sugg li').length", 20)
    check('autocomplete suggestions appear', bool(sug), sug)
    if sug:
        b.js("(() => { const li = document.querySelector('.sugg li'); li.dispatchEvent(new MouseEvent('mousedown', {bubbles: true})); })()"); time.sleep(0.4)
        click_text(b, 'Explore Neighbourhood')
        ok = b.wait("document.querySelector('.ready') ? 'ready' : document.querySelector('.ld-card.err') ? 'err' : ''", 150)
        check('searched address loads', ok == 'ready', ok)
        print('bondi', b.js(f"JSON.stringify({{lh: {G}.world.rules.leftHand, units: {G}.world.units, coast: {G}.world.coast, place: {G}.place.main}})"))
        click_text(b, 'Start driving'); time.sleep(2); b.shot(f'{OUT}/w_bondi.png')
        b.js("document.querySelector('[aria-label=\"Pause\"]').click()"); time.sleep(0.4); click_text(b, 'Exit to menu'); time.sleep(1)
    # error screen: no streets (open ocean)
    b.js("(() => { const i = document.querySelector('.search input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Point Nemo'); i.dispatchEvent(new Event('input', { bubbles: true })); })()")
    time.sleep(0.3)
    click_text(b, 'Explore Neighbourhood')
    e = b.wait("document.querySelector('.ld-card.err')?.innerText || document.querySelector('.msg')?.innerText || ''", 120)
    print('error case ->', (e or '')[:160])
    check('helpful error for a place with no streets', bool(e))
    b.shot(f'{OUT}/w_error.png')
    errs = [l for l in b.logs if l.startswith('EXC')]
    check('no uncaught exceptions', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
