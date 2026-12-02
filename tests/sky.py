import sys, os, time
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd')
b = Browser('http://localhost:8890/?op=http://localhost:8891/')
try:
    print(load_sample(b)); click_text(b, 'Start driving'); time.sleep(1)
    G = "window.__nd.game"
    b.js(f"{G}.env.cycle = false; {G}.setTime(11.5)"); time.sleep(2)
    b.js(f"(() => {{ const g = {G}, o = g.veh.origin(); g.debugCam = {{pos: o.clone().add(new o.constructor(0, 2, 0)), target: o.clone().add(new o.constructor(30, 9, 30)), fov: 75}}; }})()"); time.sleep(2); b.shot(f'{OUT}/sky2.png')
finally:
    b.close()
