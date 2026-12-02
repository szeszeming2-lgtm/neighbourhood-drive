import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
b = Browser('http://localhost:8890/?op=http://localhost:8891/')
G = "window.__nd.game"
try:
    print(load_sample(b, 'London terraces')); click_text(b, 'Start driving'); time.sleep(1)
    b.js(f"window.__toasts = []; {G}.on('toast', t => window.__toasts.push(t)); {G}.on('streaming', s => window.__toasts.push('streaming:' + s))")
    b.js(f"{G}.teleport(1250, 0)")
    for i in range(40):
        time.sleep(3)
        info = b.js(f"JSON.stringify({{built: [...{G}.world.tiles.values()].filter(t => t.built).map(t => t.key), loading: !!{G}.world.loading, toasts: window.__toasts.slice(-4), pos: (() => {{ const o = {G}.veh.origin(); return [Math.round(o.x), Math.round(o.z)]; }})()}})")
        print(i, info)
        if '"2,' in info and '"3,' in info: break
    print([l for l in b.logs if 'tile' in l or 'EXC' in l or 'error' in l][:8])
finally:
    b.close()
