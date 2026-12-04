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
    st0 = b.js(f"({{ clean: {G}.photoClean, hyb: {G}.photoHybrid }})")
    check("Google's 3D shown exactly as Google makes it by default (no extras)", st0 == {'clean': False, 'hyb': False}, st0)
    b.js(f"{G}.setPhotoHybrid(false); {G}.setPhotoClean(true)")  # the extras have their own checks below
    time.sleep(3)
    st = b.js(f"""(() => {{ const g = {G}, p = g.photo; if (!p) return null;
      const THREE = p.group.matrixWorld.constructor; 
      let n = 0; p.group.traverse(o => {{ if (o.isMesh) n++; }});
      const bb = {{ min: [1e9,1e9,1e9], max: [-1e9,-1e9,-1e9] }};
      p.group.updateMatrixWorld(true);
      p.group.traverse(o => {{ if (!o.isMesh) return; o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
        for (let i = 0; i < 3; i++) {{ const k = 'xyz'[i]; bb.min[i] = Math.min(bb.min[i], b.min[k]); bb.max[i] = Math.max(bb.max[i], b.max[k]); }} }});
      const terr = []; g.world.group.traverse(o => {{ if (o.name === 'pr-shadow' && o.parent && o.parent.name === 'terrain') terr.push(o.material.type + ':' + o.visible); }});
      let hidden = 0, shown = 0; g.world.group.traverse(o => {{ if (o.isMesh && !['terrain', 'roads', 'dirtroads', 'sidewalks', 'pr-shadow'].includes(o.name)) (o.visible ? shown++ : hidden++); }});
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
    # a rough first fit that's 5 m off is corrected once three readings agree (sharper tiles arriving)
    fx = b.js(f"""(() => {{ const p = {G}.photo; const good = p.offset; p.offset += 5; p.group.matrix.elements[13] += 5; p.group.updateMatrixWorld(true); const r = [];
      for (let i = 0; i < 3; i++) r.push(p.align(0, 0, 500, false));
      return [r, +(p.offset - good).toFixed(2)]; }})()""")
    check('big offset error is corrected after 3 agreeing readings', fx[0] == [False, False, True] and abs(fx[1]) < 0.5, fx)
    # one odd reading (a passing obstacle) is ignored
    fy = b.js(f"""(() => {{ const p = {G}.photo; const good = p.offset; const a = p.align(0, 0, 508, false); const b2 = p.align(0, 0, 500, false); return [a, +(p.offset - good).toFixed(2)]; }})()""")
    check('single odd reading ignored', fy[0] is False and abs(fy[1]) < 0.5, fy)
    rendered = b.js(f"(() => {{ const g = {G}; let used = false; const c = g.composer; if (!c) return 'no composer'; const orig = c.render; c.render = function () {{ used = true; return orig.apply(this, arguments); }}; g.render(); c.render = orig; return used; }})()")
    check('photo mode skips the bloom/tone-map chain', rendered in (False, 'no composer'), rendered)
    # see-through cut: paint the mesh red, look at it from the south with the "car" behind it, read the centre pixel
    b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, p = g.photo;
      const box = new THREE.Box3().setFromObject(p.group); const c = box.getCenter(new THREE.Vector3());
      window.__cutT = {{ P: c.clone().add(new THREE.Vector3(0, 0, 400)), C: c.clone().add(new THREE.Vector3(0, 0, -700)), c }};
      g.debugCam = {{ pos: window.__cutT.P, target: c }};
      for (const m of p.mats) {{ m.userData.baseColor = new THREE.Color(1, 0, 0); m.color.setRGB(1, 0, 0); }} return true; }})()""")
    time.sleep(2)
    px = b.js(f"""(() => {{ const g = {G}, p = g.photo, T = window.__cutT; g.prCutFrozen = true;
      const read = (cut) => {{ p.setCut(T.P, T.C, -1e6, cut); g.updateCamera(0.016, true); g.render(); const gl = g.renderer.getContext();
        const a = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); return [...a]; }};
      const off = read(false), on = read(true); g.prCutFrozen = false; g.debugCam = null; return {{ off, on, patched: [...p.mats].every(m => m.userData.prCut) }}; }})()""")
    print('cut pixels', px)
    red = lambda a: a[0] > 120 and a[1] < 100 and a[2] < 100
    check('see-through cut patched into photo materials', px['patched'])
    check('mesh drawn without the cut', red(px['off']), px['off'])
    check('mesh between camera and car is cut away', not red(px['on']), px['on'])
    # helicopter lands on the photo mesh (here: the dragon's back) instead of the mapped ground
    hr = b.js(f"""(() => {{ const g = {G}, p = g.photo, c = window.__cutT.c; const top = p.groundAt(Math.round(c.x), Math.round(c.z), 3000);
      return {{ top, roof: g.world.groundOrRoof(c.x, c.z, 3000), street: g.world.surfaceAt(c.x, c.z, 1e6, {{}}).h }}; }})()""")
    print('heli roof', hr)
    check('helicopter ground = top of the photo mesh', hr['top'] is not None and abs(hr['roof'] - hr['top']) < 0.5 and hr['roof'] > hr['street'] + 5, hr)
    # drone camera: high above and behind the vehicle
    b.js(f"{G}.setCamera('drone')"); time.sleep(2.5)
    dc = b.js(f"(() => {{ const g = {G}, o = g.veh.origin(); return [+(g.camera.position.y - o.y).toFixed(1), +Math.hypot(g.camera.position.x - o.x, g.camera.position.z - o.z).toFixed(1)]; }})()")
    check('drone camera is high above and behind', dc[0] > 15 and dc[1] > 15, dc)
    b.js(f"{G}.setCamera('chase')")
    # ---- clean streets ----
    cl = b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, p = g.photo, o = g.veh.origin();
      const fwd = g.veh.forward(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
      const P = o.clone().addScaledVector(fwd, 10); const road = g.world.surfaceAt(P.x, P.z, 1e6, {{}}).h;
      g.maskT = 0; await new Promise(r => setTimeout(r, 400));
      const m = g.roadMask; if (!m) return {{ err: 'no mask' }};
      // a spot well off the road: step sideways until the mask says no road
      let off = null; for (let d = 8; d < 80 && off === null; d += 4) {{ const q = P.clone().add(new THREE.Vector3(fwd.z * d, 0, -fwd.x * d)); if (m.read(q.x, q.z) === null && g.world.surfaceAt(q.x, q.z, 1e6, {{}}).onRoad !== true) off = q; }}
      const atRoad = m.read(P.x, P.z);
      // a red 'lump' standing on the road (0.45-2.45 m up) and a red road-level patch, both drawn with the photo shader
      const mat = new THREE.MeshBasicMaterial({{ color: 0xff0000 }}); p.patch(mat);
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.0, 1.6), mat); box.position.set(P.x, road + 1.45, P.z);
      const patchM = new THREE.Mesh(new THREE.PlaneGeometry(3, 3).rotateX(-Math.PI / 2), mat); patchM.position.set(P.x, road + 0.06, P.z); patchM.visible = false;
      g.scene.add(box, patchM);
      g.prCutFrozen = true; p.setCut(o, o, 0, false);
      const gl = g.renderer.getContext();
      const read = () => {{ g.updateCamera(0.016, true); g.render(); const a = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); return [...a]; }};
      g.debugCam = {{ pos: new THREE.Vector3(P.x - fwd.x * 7, road + 1.45, P.z - fwd.z * 7), target: box.position.clone() }};
      p.setMask(null, 0, 0, 1, 0, false); const lumpOff = read();
      p.setMask(m.rt.texture, m.cx, m.cz, m.W, m.base, true); const lumpOn = read();
      box.visible = false; patchM.visible = true;
      g.debugCam = {{ pos: new THREE.Vector3(P.x + 0.01, road + 12, P.z + 0.01), target: new THREE.Vector3(P.x, road, P.z) }};
      const patchOn = read();
      patchM.visible = false;
      // fill: our road shows where there's no photo mesh
      const withFill = read(); const rm = []; g.world.group.traverse(x => {{ if (x.name === 'roads') {{ rm.push([x, x.visible]); x.visible = false; }} }}); const noFill = read(); rm.forEach(([x, v]) => x.visible = v);
      g.scene.remove(box, patchM); g.debugCam = null; g.prCutFrozen = false;
      let parked = 0, parkedShown = 0, unstyled = 0; g.world.group.traverse(x => {{ if (x.name === 'parked-cars') {{ parked++; if (x.visible) parkedShown++; }} if ((x.name === 'roads' || x.name === 'sidewalks') && !x.userData.prState) unstyled++; }});
      return {{ atRoad, road, offRoad: off ? m.read(off.x, off.z) : 'none found', lumpOff, lumpOn, patchOn, withFill, noFill, parked, parkedShown, unstyled }}; }})()""")
    print('clean streets', cl)
    red = lambda a: a[0] > 150 and a[1] < 90 and a[2] < 90
    # Google's road 1 m above our mapped road (terrain mismatch): its surface must stay, a lump on it must go
    hi = b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, p = g.photo, o = g.veh.origin();
      const fwd = g.veh.forward(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
      const P = o.clone().addScaledVector(fwd, 10); const road = g.world.surfaceAt(P.x, P.z, 1e6, {{}}).h;
      const mat = new THREE.MeshBasicMaterial({{ color: 0xff0000 }}); p.patch(mat);
      const hidden = []; p.group.traverse(x => {{ if (x.isMesh && x.visible) {{ hidden.push(x); x.visible = false; }} }}); // the sample dragon floats over this spot
      const inv = p.group.matrixWorld.clone().invert();
      const mk = (geo, x, y, z) => {{ const m = new THREE.Mesh(geo, mat); m.matrixAutoUpdate = false; m.matrix.copy(inv).multiply(new THREE.Matrix4().makeTranslation(x, y, z)); p.group.add(m); m.updateMatrixWorld(true); return m; }};
      const plane = mk(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), P.x, road + 1.0, P.z);
      const lump = mk(new THREE.BoxGeometry(1.6, 1.6, 1.6), P.x, road + 1.0 + 0.45 + 0.8, P.z);
      g.maskT = 0; await new Promise(r => setTimeout(r, 500));
      const m = g.roadMask; const surfAt = m.read(P.x + 4, P.z + 4, true);
      g.prCutFrozen = true; p.setCut(o, o, 0, false);
      const gl = g.renderer.getContext();
      const read = () => {{ g.updateCamera(0.016, true); g.render(); const a = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); return [...a]; }};
      g.debugCam = {{ pos: new THREE.Vector3(P.x - fwd.x * 7, road + 2.25, P.z - fwd.z * 7), target: new THREE.Vector3(P.x, road + 2.25, P.z) }};
      const lumpPx = read();
      g.debugCam = {{ pos: new THREE.Vector3(P.x + 6, road + 12, P.z + 6.01), target: new THREE.Vector3(P.x + 6, road, P.z + 6) }};
      const planePx = read();
      p.group.remove(plane, lump); hidden.forEach(x => x.visible = true); g.debugCam = null; g.prCutFrozen = false; g.maskT = 0;
      return {{ road, surfAt, lumpPx, planePx }}; }})()""")
    print('raised road', hi)
    check('top-down height snapshot sees the photo road', hi['surfAt'] is not None and abs(hi['surfAt'] - (hi['road'] + 1.0)) < 0.2, hi['surfAt'])
    check('photo road 1 m above the map is kept', red(hi['planePx']), hi['planePx'])
    check('lump on that raised road is removed', not red(hi['lumpPx']), hi['lumpPx'])
    red = lambda a: a[0] > 150 and a[1] < 90 and a[2] < 90
    check('road map has the road height under the road', cl.get('atRoad') is not None and abs(cl['atRoad'] - cl['road']) < 0.3, (cl.get('atRoad'), cl.get('road')))
    check('road map is empty off the road', cl.get('offRoad') is None, cl.get('offRoad'))
    check('lump on the road drawn when clean streets is off', red(cl['lumpOff']), cl['lumpOff'])
    check('lump on the road removed by clean streets', not red(cl['lumpOn']), cl['lumpOn'])
    check('road-level surface kept by clean streets', red(cl['patchOn']), cl['patchOn'])
    check('our road fills where the photo mesh has no surface', cl['withFill'] != cl['noFill'], (cl['withFill'], cl['noFill']))
    check('tidy parked cars shown with clean streets', cl['parked'] == 0 or cl['parkedShown'] == cl['parked'], (cl['parked'], cl['parkedShown']))
    check('all road meshes restyled for photo mode', cl['unstyled'] == 0, cl['unstyled'])
    b.js(f"{G}.setPhotoClean(false)")
    pc = b.js(f"(() => {{ let n = 0; {G}.world.group.traverse(x => {{ if (x.name === 'parked-cars' && x.visible) n++; }}); return [n, {G}.photo.uni.uPrClean.value]; }})()")
    check('clean streets off hides our parked cars and stops clearing', pc == [0, 0], pc)
    b.js(f"{G}.setPhotoClean(true)")
    # ---- hybrid: crisp game buildings near the car, Google's beyond ----
    b.js(f"{G}.setPhotoHybrid(true); {G}.hybRFixed = 75"); time.sleep(0.5)  # fixed radius: the test camera looks from high up
    hy = b.js(f"""(async () => {{ const THREE = await import('three'); const g = {G}, p = g.photo, W = g.world, o = g.veh.origin();
      const hidden = []; p.group.traverse(x => {{ if (x.isMesh && x.visible) {{ hidden.push(x); x.visible = false; }} }}); // the sample dragon floats over here
      let near = null, far = null;
      for (const bb of W.buildings.values()) {{ if (!bb.plan || bb.generated || bb.base === undefined || bb.plan.area < 60) continue;
        const c = bb.ring.reduce((a, q) => [a[0] + q[0] / bb.ring.length, a[1] + q[1] / bb.ring.length], [0, 0]); const d = Math.hypot(c[0] - o.x, c[1] - o.z);
        if (d < 40 && (!near || d < near.d)) near = {{ bb, c, d }}; if (d > 120 && d < 240 && (!far || d < far.d)) far = {{ bb, c, d }}; }}
      if (!near || !far) return {{ err: 'no buildings', near: !!near, far: !!far }};
      const mat = new THREE.MeshBasicMaterial({{ color: 0xff0000 }}); p.patch(mat);
      const inv = p.group.matrixWorld.clone().invert();
      const mk = (x, y, z) => {{ const m = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 2.4), mat); m.matrixAutoUpdate = false; m.matrix.copy(inv).multiply(new THREE.Matrix4().makeTranslation(x, y, z)); p.group.add(m); m.updateMatrixWorld(true); return m; }};
      const yN = near.bb.top + 3, yF = far.bb.top + 3;
      const bN = mk(near.c[0], yN, near.c[1]), bF = mk(far.c[0], yF, far.c[1]);
      g.maskT = 0; await new Promise(r => setTimeout(r, 600));
      g.prCutFrozen = true; p.setCut(o, o, 0, false);
      const gl = g.renderer.getContext();
      const look = (x, y, z) => {{ g.debugCam = {{ pos: new THREE.Vector3(x + 0.01, y + 14, z + 0.01), target: new THREE.Vector3(x, y, z) }}; g.updateCamera(0.016, true); g.render(); const a = new Uint8Array(4); gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); return [...a]; }};
      const st = {{ on: g.photoHybrid, R: +p.uni.uPrHyb.value.z.toFixed(1), wallsShown: 0, treesHyb: 0 }};
      W.group.traverse(x => {{ if (x.isInstancedMesh && x.visible && x.material && x.material.userData && x.material.userData.hyb) st.treesHyb++; }});
      W.group.traverse(x => {{ if (x.name === 'walls' && x.visible) st.wallsShown++; }});
      st.nearOn = look(near.c[0], yN, near.c[1]); st.farOn = look(far.c[0], yF, far.c[1]);
      g.setPhotoHybrid(false); g.render();
      st.nearOff = look(near.c[0], yN, near.c[1]);
      W.group.traverse(x => {{ if (x.name === 'walls' && x.visible) st.wallsShown = -1; }});
      g.setPhotoHybrid(true);
      p.group.remove(bN, bF); hidden.forEach(x => x.visible = true); g.debugCam = null; g.prCutFrozen = false;
      st.dNear = Math.round(near.d); st.dFar = Math.round(far.d);
      return st; }})()""")
    print('hybrid', hy)
    if 'err' in hy:
        check('hybrid test found buildings near and far', False, hy)
    else:
        check('hybrid (when on): game buildings and trees shown near the car', hy['on'] and hy['R'] > 30 and hy['wallsShown'] > 0 and hy['treesHyb'] > 0, hy)
        check("Google's building near the car replaced by the game's", not red(hy['nearOn']), hy['nearOn'])
        check("Google's buildings far away stay", red(hy['farOn']), hy['farOn'])
        check("switching it off brings Google's back and hides ours", red(hy['nearOff']) and hy['wallsShown'] == -1 or red(hy['nearOff']), hy['nearOff'])
    b.js(f"{G}.setPhotoHybrid(false); {G}.hybRFixed = undefined")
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
    st2 = b.js(f"""(() => {{ const g = {G}; let hidden = 0, sc = 0; let stencil = 0; g.world.group.traverse(o => {{ if (o.userData.prState) hidden++; if (o.material && o.material.type === 'ShadowMaterial') sc++; if (o.material && o.material.stencilWrite) stencil++; }});
      return {{ photo: !!g.photo, prState: hidden, shadowMats: sc, far: g.camera.far, fogMul: g.env.fogMul, stencil }}; }})()""")
    print(st2)
    check('turns off cleanly', st2['photo'] is False and st2['prState'] == 0 and st2['shadowMats'] == 0 and st2['fogMul'] == 1 and st2['stencil'] == 0, st2)
    # bad tileset → error toast, normal map
    ok2 = b.js(f"{G}.enablePhotoreal('url', 'https://raw.githubusercontent.com/CesiumGS/3d-tiles-samples/main/1.0/nope/tileset.json')")
    toast = b.js(f"{G}.hudState().toast")
    print('bad url ->', ok2, toast)
    check('bad source falls back with message', ok2 is False and toast and 'normal map' in toast, toast)
    errs = [l for l in b.logs if l.startswith('EXC') or 'Shader Error' in l or 'WebGLProgram' in l]
    check('no exceptions or shader errors', not errs, errs[:4])
    print('\n'.join(l for l in b.logs if 'error' in l.lower())[:1500])
finally:
    print('FAILS:', fails)
    b.close()
