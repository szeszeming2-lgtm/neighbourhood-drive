import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
b = Browser('http://localhost:8890/?op=http://localhost:8891/')
try:
    print(load_sample(b))
    click_text(b, 'Start driving'); time.sleep(1)
    b.js("window.__nd.game.input.keys.add('KeyW')")
    for i in range(8):
        time.sleep(0.5)
        print(b.js("(() => { const v = window.__nd.game.veh; return JSON.stringify({spd: +(v.speed*3.6).toFixed(1), rpm: Math.round(v.rpm), g: v.gear, ...v.dbg, Fz: v.wheels.map(w => Math.round(w.Fz)), slip: v.wheels.map(w => +w.slip.toFixed(2)), surf: v.wheels.map(w => w.surf), thr: v.throttle}); })()"))
finally:
    b.close()
