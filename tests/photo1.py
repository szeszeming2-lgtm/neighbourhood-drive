"""Photorealistic 3D pipeline with a public 3D Tiles sample (no key needed): loads, orients (up = +y), aligns, toggles off."""
import sys, os, time, json
sys.path.insert(0, os.path.dirname(__file__))
from cdp import Browser, click_text, load_sample
OUT = os.environ.get('ND_OUT', '/tmp/nd'); os.makedirs(OUT, exist_ok=True)
SAMPLE = 'https://raw.githubusercontent.com/CesiumGS/3d-tiles-samples/main/1.0/TilesetWithDiscreteLOD/tileset.json'
b = Browser('http://localhost:8890/?op=http://localhost:8891/', port=int(os.environ.get('ND_PORT', 9472)))
G = "window.__nd.game"
fails = []
def check(name, cond, info=''):
    print(('PASS ' if cond else 'FAIL ') + name + (' — ' + str(info) if info else ''))
    if not cond: fails.append(name)
try:
    print(load_sample(b, 'Suburban California'))
    click_text(b, 'Start driving'); time.sleep(1)
    # put the sample tileset's origin (Exton, PA) at our local origin
    b.js(f"{G}.place = {{ ...{G}.place, lat: 40.04252, lon: -75.61214 }}")
    t0 = time.time()
    ok = b.js(f"{G}.enablePhotoreal('url', {json.dumps(SAMPLE)})")
    print('enable ->', ok, round(time.time() - t0, 1), 's')
    check('photoreal starts', ok is True)
    time.sleep(3)
    st = b.js(f"""(() => {{ const g = {G}, p = g.photo; if (!p) return null;
      const THREE = p.group.matrixWorld.constructor; 
      let n = 0; p.group.traverse(o => {{ if (o.isMesh) n++; }});
      const bb = {{ min: [1e9,1e9,1e9], max: [-1e9,-1e9,-1e9] }};
      p.group.updateMatrixWorld(true);
      p.group.traverse(o => {{ if (!o.isMesh) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
        for (let i = 0; i < 3; i++) {{ const k = 'xyz'[i]; bb.min[i] = Math.min(bb.min[i], b.min[k]); bb.max[i] = Math.max(bb.max[i], b.max[k]); }} }});
      const terr = []; g.world.group.traverse(o => {{ if (o.name === 'terrain') terr.push(o.material.type + ':' + o.visible); }});
      let hidden = 0, shown = 0; g.world.group.traverse(o => {{ if (o.isMesh && o.name !== 'terrain' && o.name !== 'roads' && o.name !== 'dirtroads') (o.visible ? shown++ : hidden++); }});
      return {{ ready: p.ready, meshes: n, loaded: p.tilesLoaded, offset: +p.offset.toFixed(2), offsetSet: p.offsetSet, bb: {{ min: bb.min.map(v => Math.round(v)), max: bb.max.map(v => Math.round(v)) }},
        terr: terr.slice(0, 2), hidden, shown, hud: g.hudState().photoreal, attrib: g.hudState().prAttrib, far: g.camera.far }}; }})()""")
    print(json.dumps(st))
    check('tiles loaded', st and st['ready'] and st['meshes'] > 0, st and st['meshes'])
    if st and st['meshes']:
        ext = [st['bb']['max'][i] - st['bb']['min'][i] for i in range(3)]
        print('extent x,y,z =', ext)
        # dragon box half-axes x 7.1 (east), y 3.1 (north), z 5.0 (up), scaled ×100
        check('east axis → x', 1000 < ext[0] < 1500, ext[0])
        check('up axis → y', 700 < ext[1] < 1100, ext[1])
        check('north axis → z', 400 < ext[2] < 700, ext[2])
        cx = (st['bb']['max'][0] + st['bb']['min'][0]) / 2; cz = (st['bb']['max'][2] + st['bb']['min'][2]) / 2
        check('centred near origin', abs(cx) < 400 and abs(cz) < 400, (cx, cz))
    # the sample has no ground, so align on a spot under the dragon instead of under the car
    b.js(f"{G}.prT = 1e9")  # stop the per-frame fit under the car while we test it by hand
    gy = b.js(f"{G}.photo.groundAt(0, 0, 3000)")
    check('raycast hits the photo mesh', gy is not None and gy > 50, gy)
    al = b.js(f"(() => {{ const p = {G}.photo; const ok = p.align(0, 0, 500, true); return [ok, p.offset, p.groundAt(0, 0, 3000)]; }})()")
    check('align moves the mesh to our ground', al[0] and abs(al[2] - 500) < 40, al)  # grid's 2nd-lowest point lands on 500
    check('our buildings hidden, ground kept as shadow catcher', st and st['hidden'] > 20 and all(t.startswith('ShadowMaterial') for t in st['terr']), st and (st['hidden'], st['shown'], st['terr']))
    check('hud flag', st and st['hud'] is True)
    b.js(f"{G}.setCamera('far')"); time.sleep(0.4)
    b.js(f"(() => {{ const g = {G}; const o = g.veh.origin(); g.debugCam = {{ pos: new o.constructor(1500, 900, 1900), target: new o.constructor(0, 0, 0) }}; }})()"); time.sleep(1.5)
    b.shot(f'{OUT}/pr_dragon.png')
    b.js(f"{G}.debugCam = null"); time.sleep(0.5)
    # drive a little with the photo mesh on
    b.js(f"{G}.input.keys.add('KeyW')"); time.sleep(3); b.js(f"{G}.input.keys.delete('KeyW')")
    spd = b.js(f"{G}.veh.speed * 3.6")
    check('still drives with photoreal on', spd > 20, round(spd, 1))
    b.shot(f'{OUT}/pr_drive.png')
    # turn off: everything comes back
    b.js(f"{G}.disablePhotoreal()"); time.sleep(0.5)
    st2 = b.js(f"""(() => {{ const g = {G}; let hidden = 0, sc = 0; g.world.group.traverse(o => {{ if (o.userData.prState) hidden++; if (o.material && o.material.type === 'ShadowMaterial') sc++; }});
      return {{ photo: !!g.photo, prState: hidden, shadowMats: sc, far: g.camera.far, fogMul: g.env.fogMul }}; }})()""")
    print(st2)
    check('turns off cleanly', st2['photo'] is False and st2['prState'] == 0 and st2['shadowMats'] == 0 and st2['fogMul'] == 1, st2)
    # bad tileset → error toast, normal map
    ok2 = b.js(f"{G}.enablePhotoreal('url', 'https://raw.githubusercontent.com/CesiumGS/3d-tiles-samples/main/1.0/nope/tileset.json')")
    toast = b.js(f"{G}.hudState().toast")
    print('bad url ->', ok2, toast)
    check('bad source falls back with message', ok2 is False and toast and 'normal map' in toast, toast)
    errs = [l for l in b.logs if l.startswith('EXC')]
    check('no exceptions', not errs, errs[:4])
    print('\n'.join(l for l in b.logs if 'error' in l.lower())[:1500])
finally:
    print('FAILS:', fails)
    b.close()
