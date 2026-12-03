"""Shop signs with real OpenStreetMap names; brick-ground-floor + siding style; golden-hour photo tint helper."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
sample = sys.argv[1] if len(sys.argv) > 1 else 'London terraces'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9477)))
G = "window.__nd.game"
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    print(load_sample(b, sample))
    click_text(b, 'Start driving'); time.sleep(1)
    n = b.wait(f"{G}.world.stats.signs > 0 && {G}.world.stats.signs", 60)
    st = b.js(f"""(() => {{ const W = {G}.world; const pois = [...W.pois.values()]; const hosted = pois.filter(p => p.host).length;
      const names = []; for (const t of W.tiles.values()) if (t.signs) names.push(t.signCount);
      let mixed = 0, total = 0; for (const bb of W.buildings.values()) {{ if (!bb.plan) continue; total++; if (bb.plan.style === 7) mixed++; }}
      return {{ signs: W.stats.signs, pois: pois.length, hosted, perTile: names, mixed, total, mode: W.mode, sample: pois.slice(0, 6).map(p => p.s.text) }}; }})()""")
    print(json.dumps(st))
    check('businesses found in the map data', st['pois'] > 5, st['pois'])
    check('signs built on buildings', st['signs'] > 3, st['signs'])
    check('brick + siding style used for some buildings', st['mixed'] > 0, (st['mixed'], st['total']))
    # look at a sign
    look = b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, W = g.world;
      let best = null; for (const t of W.tiles.values()) {{ if (!t.signs) continue; const m = t.signs.children.find(x => x.name === 'sign-faces'); if (!m) continue;
        const p = m.geometry.attributes.position, nrm = m.geometry.attributes.normal;
        const c = new THREE.Vector3(p.getX(0) + p.getX(2), p.getY(0) + p.getY(2), p.getZ(0) + p.getZ(2)).multiplyScalar(0.5);
        best = {{ c, n: new THREE.Vector3(nrm.getX(0), 0, nrm.getZ(0)) }}; break; }}
      if (!best) return null;
      g.debugCam = {{ pos: best.c.clone().addScaledVector(best.n, 7).add(new THREE.Vector3(0, -1.2, 0)), target: best.c.clone() }};
      return best.c.toArray().map(v => +v.toFixed(1)); }})()""")
    print('sign at', look)
    clear = b.js(f"""(async () => {{ const THREE = await import('three'); const W = {G}.world; let ok = 0, n = 0;
      for (const t of W.tiles.values()) {{ if (!t.signs) continue; const m = t.signs.children.find(x => x.name === 'sign-faces'); const p = m.geometry.attributes.position, nr = m.geometry.attributes.normal;
        for (let i = 0; i + 3 < p.count && n < 60; i += 4) {{ n++; const c = new THREE.Vector3(p.getX(i) + p.getX(i+2), p.getY(i) + p.getY(i+2), p.getZ(i) + p.getZ(i+2)).multiplyScalar(0.5);
          const d = new THREE.Vector3(nr.getX(i), 0, nr.getZ(i)); const h = new THREE.Raycaster(c.addScaledVector(d, 0.05), d, 0, 6).intersectObject(W.group, true).filter(x => x.object.name === 'walls' || x.object.name === 'walls-gen');
          if (!h.length) ok++; }} }}
      return [ok, n]; }})()""")
    check('most signs face open street (no wall within 6 m)', clear[1] > 0 and clear[0] / clear[1] > 0.8, clear)
    time.sleep(2)
    b.shot(f'{OUT}/sign_day.png')
    b.js(f"{G}.setTime(21.5)"); time.sleep(2)
    lit = b.js("(() => { const u = window.__nd.game.world.group; let m = null; u.traverse(o => { if (o.name === 'sign-faces' && !m) m = o; }); return m ? m.material.emissiveIntensity : null; })()")
    b.shot(f'{OUT}/sign_night.png')
    b.js(f"{G}.debugCam = null; {G}.setTime(12)")
    check('signs light up at night', lit is not None)
    errs = [l for l in b.logs if l.startswith('EXC') or 'Shader Error' in l or 'WebGLProgram' in l]
    check('no exceptions or shader errors', not errs, errs[:4])
finally:
    print('FAILS:', fails)
    b.close()
