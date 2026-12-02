"""Smoke test the published site: desktop drive + phone landscape controls."""
import sys, os, time, math
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
URL = os.environ.get('ND_LIVE', 'https://szeszeming2-lgtm.github.io/neighbourhood-drive/')
OUT = os.environ.get('ND_OUT', '/tmp/nd')
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
G = "window.__nd.game"
b = Browser(URL)
try:
    t0 = time.time()
    st = load_sample(b, 'Sydney inner suburb', 150)
    check('live desktop load', st == 'ready', f'{st} in {time.time()-t0:.1f}s, source={b.js(G + ".world.mode") if st == "ready" else "-"}')
    click_text(b, 'Start driving'); time.sleep(1)
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(4)
    spd = b.js(f"{G}.veh.speed * 3.6")
    check('live: drives', spd > 30, round(spd, 1))
    b.shot(f'{OUT}/live_desktop.png')
    errs = [l for l in b.logs if l.startswith('EXC')]
    check('live: no exceptions', not errs, errs[:3])
finally:
    b.close()
b = Browser(URL, w=844, h=390, mobile=True, dpr=2, port=9472)
try:
    st = load_sample(b, 'London terraces', 150)
    check('live phone load', st == 'ready', st)
    click_text(b, 'Start driving'); time.sleep(1.5)
    gas = b.js("(() => { const r = document.querySelector('.pedal.gas').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()")
    b.touch('touchStart', [(1, tuple(gas))]); time.sleep(3)
    spd = b.js(f"{G}.veh.speed * 3.6")
    b.touch('touchEnd', [])
    check('live phone: gas pedal drives', spd > 20, round(spd, 1))
    b.shot(f'{OUT}/live_phone.png')
finally:
    b.close()
print('FAILS:', fails)
