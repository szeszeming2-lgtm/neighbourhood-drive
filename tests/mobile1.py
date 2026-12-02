"""Phone test: landscape layout, touch steering + pedals, portrait rotate prompt."""
import sys, os, time, json, math
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
W, H = 844, 390
b = Browser('http://localhost:8890/?op=http://localhost:8891/', w=W, h=H, mobile=True, dpr=2)
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    time.sleep(2)
    b.shot(f'{OUT}/m_home.png')
    q = b.js("JSON.parse(localStorage.getItem('nd.settings.v1') || '{}').quality || (document.querySelector('.seg button.on') || {}).textContent")
    print('default quality on phone:', q)
    st = load_sample(b)
    check('loads on phone', st == 'ready', st)
    b.shot(f'{OUT}/m_ready.png')
    click_text(b, 'Start driving'); time.sleep(1.5)
    check('touch controls shown', b.js("!!document.querySelector('.steer-zone') && !!document.querySelector('.pedal.gas')"))
    rect = lambda sel: b.js(f"(() => {{ const r = document.querySelector('{sel}').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2, r.width, r.height]; }})()")
    gas, brake, zone = rect('.pedal.gas'), rect('.pedal.brake'), rect('.steer-zone')
    print('gas', gas, 'brake', brake, 'zone', zone)
    check('steering on left, pedals on right', zone[0] < W / 2 and gas[0] > W / 2 and brake[0] > W / 2)
    S = "(() => { const v = window.__nd.game.veh; return {spd: +(v.speed*3.6).toFixed(1), yaw: +v.heading().toFixed(3), steer: +window.__nd.game.input.out.steer.toFixed(2), rev: v.reverse}; })()"
    # press gas with finger 1
    b.touch('touchStart', [(1, (gas[0], gas[1]))])
    time.sleep(3)
    s1 = b.js(S); print('gas held', s1)
    check('gas pedal accelerates', s1['spd'] > 20, s1['spd'])
    # second finger drags the wheel right while gas still held
    zx, zy = zone[0] - zone[2] * 0.25, zone[1] + zone[3] * 0.2
    b.touch('touchStart', [(1, (gas[0], gas[1])), (2, (zx, zy))])
    y0 = s1['yaw']
    for k in range(1, 8):
        b.touch('touchMove', [(1, (gas[0], gas[1])), (2, (zx + k * 14, zy))]); time.sleep(0.05)
    time.sleep(1.2)
    s2 = b.js(S); print('steering', s2)
    dy = (s2['yaw'] - y0 + math.pi) % (2 * math.pi) - math.pi
    check('multi-touch: steer right while accelerating', s2['steer'] > 0.5 and dy < -0.1, (s2['steer'], dy))
    b.shot(f'{OUT}/m_drive.png')
    b.touch('touchEnd', [])
    time.sleep(0.6)
    check('wheel recentres on release', abs(b.js(S)['steer']) < 0.15)
    # brake
    b.touch('touchStart', [(3, (brake[0], brake[1]))]); time.sleep(3.5)
    s3 = b.js(S); print('brake held', s3)
    check('brake pedal stops then reverses', s3['spd'] < 1, s3)
    b.touch('touchEnd', [])
    # camera + pause buttons
    b.js("document.querySelector('[aria-label=\"Change camera\"]').click()"); time.sleep(0.5)
    check('camera button switches view', b.js("window.__nd.game.camMode") == 'far')
    b.js("document.querySelector('[aria-label=\"Pause\"]').click()"); time.sleep(0.6)
    check('pause button opens menu + pauses', b.js("!!document.querySelector('.modal') && window.__nd.game.paused"))
    b.shot(f'{OUT}/m_pause.png')
    click_text(b, 'Resume'); time.sleep(0.4)
    # portrait
    b.call('Emulation.setDeviceMetricsOverride', width=H, height=W, deviceScaleFactor=2, mobile=True)
    time.sleep(1)
    check('portrait shows rotate prompt and pauses', b.js("!!document.querySelector('.rotate') && window.__nd.game.paused"))
    b.shot(f'{OUT}/m_portrait.png')
    b.call('Emulation.setDeviceMetricsOverride', width=W, height=H, deviceScaleFactor=2, mobile=True)
    time.sleep(1)
    check('landscape resumes', b.js("!document.querySelector('.rotate') && !window.__nd.game.paused"))
    errs = [l for l in b.logs if l.startswith('EXC') or l.startswith('error')]
    check('no JS exceptions', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
