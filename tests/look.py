"""Visual check: capture views (street, aerial, junction, night, rain, cockpit)."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
sample = sys.argv[1] if len(sys.argv) > 1 else 'Suburban California'
tag = sys.argv[2] if len(sys.argv) > 2 else 'a'
q = os.environ.get('ND_Q')
b = Browser('http://localhost:8890/?op=http://localhost:8891/', w=1280, h=720, port=int(os.environ.get('ND_PORT', 9471)))
try:
    if q:
        b.js(f"localStorage.setItem('nd.settings.v1', JSON.stringify({{quality: '{q}'}})); location.reload()"); time.sleep(2)
    print(load_sample(b, sample))
    click_text(b, 'Start driving'); time.sleep(1.5)
    G = "window.__nd.game"
    b.js(f"{G}.env.cycle = false; {G}.setTime(10.5)")
    time.sleep(1); b.shot(f'{OUT}/{tag}_street.png')
    # aerial
    b.js(f"(() => {{ const g = {G}, o = g.veh.origin(); g.debugCam = {{pos: o.clone().add(new o.constructor(-60, 55, 60)), target: o.clone()}}; }})()")
    time.sleep(1.5); b.shot(f'{OUT}/{tag}_aerial.png')
    # signalised junction
    sig = b.js(f"(() => {{ const g = {G}; const o = g.veh.origin(); let best = null, bd = 1e9; for (const N of g.world.net.nodes.values()) {{ if (!N.signal || !g.world.isLoadedAt(N.x, N.z)) continue; const d = Math.hypot(N.x - o.x, N.z - o.z); if (d < bd) {{ bd = d; best = N; }} }} if (!best) return null; const e = best.ends[0]; const u = e.u; const h = g.world.heightAt(best.x, best.z); g.debugCam = {{pos: new o.constructor(best.x + u[0] * 28 + u[1] * 6, h + 4.5, best.z + u[1] * 28 - u[0] * 6), target: new o.constructor(best.x, h + 2, best.z)}}; return [best.x, best.z, best.ends.length]; }})()")
    print('junction', sig)
    time.sleep(2); b.shot(f'{OUT}/{tag}_junction.png')
    b.js(f"{G}.debugCam = null")
    # night
    b.js(f"{G}.setTime(21.5)"); time.sleep(3); b.shot(f'{OUT}/{tag}_night.png')
    # rain day
    b.js(f"{G}.setTime(13); {G}.setWeather('rain')"); time.sleep(5); b.shot(f'{OUT}/{tag}_rain.png')
    b.js(f"{G}.setWeather('clear', true); {G}.env.setWeather('clear', true); (async () => {{ const m = await import('/src/env/environment.js'); const st = m.sunTimes({G}.place.lat, {G}.env.doy); {G}.setTime(st.set - 0.7); }})()"); time.sleep(3); b.shot(f'{OUT}/{tag}_golden.png')
    b.js(f"{G}.setTime(11.5)"); time.sleep(2)
    b.js(f"(() => {{ const g = {G}, o = g.veh.origin(); g.debugCam = {{pos: o.clone().add(new o.constructor(0, 2, 0)), target: o.clone().add(new o.constructor(30, 14, 30)), fov: 75}}; }})()"); time.sleep(1.5); b.shot(f'{OUT}/{tag}_sky.png'); b.js(f"{G}.debugCam = null")
    b.js(f"{G}.setTime(10.5); {G}.setCamera('cockpit')"); time.sleep(1.5); b.shot(f'{OUT}/{tag}_cockpit.png')
    errs = [l for l in b.logs if l.startswith('EXC') or l.startswith('error')]
    print('errors', errs[:5])
finally:
    b.close()
