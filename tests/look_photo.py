"""Drone-angle golden-hour screenshot of a brick + siding building (style 7), ideally one with a sign."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
sample = sys.argv[1] if len(sys.argv) > 1 else 'Suburban California'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9479)))
G = "window.__nd.game"
try:
    print(load_sample(b, sample))
    click_text(b, 'Start driving'); time.sleep(1)
    b.wait(f"{G}.world.stats.signs >= 0", 30); time.sleep(8)
    r = b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, W = g.world;
      const signed = new Set(); for (const p of W.pois.values()) if (p.host) signed.add(p.host.id);
      let best = null;
      for (const bb of W.buildings.values()) {{ if (!bb.plan || bb.plan.style !== 7 || bb.base === undefined || !bb.plan.front) continue;
        const sc = (signed.has(bb.id) ? 100 : 0) + bb.plan.levels * 5 + Math.min(bb.plan.area, 400) / 40;
        if (!best || sc > best.sc) best = {{ b: bb, sc }}; }}
      if (!best) return null;
      const bb = best.b, f = bb.plan.front; const c = bb.ring.reduce((a, p) => [a[0] + p[0] / bb.ring.length, a[1] + p[1] / bb.ring.length], [0, 0]);
      const tgt = new THREE.Vector3(c[0], bb.base + bb.plan.wallH * 0.6, c[1]);
      const dir = new THREE.Vector3(f.ox, 0, f.oz).normalize(); const side = new THREE.Vector3(-dir.z, 0, dir.x);
      g.debugCam = {{ pos: tgt.clone().addScaledVector(dir, 26).addScaledVector(side, 14).add(new THREE.Vector3(0, 15, 0)), target: tgt }};
      const {{ sunTimes }} = await import('/src/env/environment.js'); g.setTime(sunTimes(g.place.lat, g.env.doy).set - 0.7); g.env.cycle = false;
      return {{ signed: signed.has(bb.id), levels: bb.plan.levels, type: bb.plan.type, area: Math.round(bb.plan.area) }}; }})()""")
    print('building', r)
    time.sleep(3)
    b.shot(f'{OUT}/photo_style.png')
finally:
    b.close()
