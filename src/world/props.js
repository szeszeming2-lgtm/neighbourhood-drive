// Street furniture: lamps, traffic lights, signs, hydrants, fences/walls, parked cars, parking stalls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GeoBuf } from './geobuf.js';
import { stopSignTex, yieldSignTex, speedSignTex, streetNameTex, concreteTex } from './textures.js';
import { parkedCarKit } from '../vehicle/carmodels.js';
import { mulberry32, idSeed, pointInPoly, minAreaRect, segDist } from '../util.js';

export const propGlobals = { lampOn: 0 };
let K = null;
function kit() {
  if (K) return K;
  const metal = new THREE.MeshStandardMaterial({ color: 0x5c6166, roughness: 0.55, metalness: 0.6 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.6, metalness: 0.4 });
  const lampLens = new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.3 });
  const signalHead = new THREE.MeshStandardMaterial({ color: 0x1d1f21, roughness: 0.7 });
  const lampBulb = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const hydrant = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.9 });
  const stone = new THREE.MeshStandardMaterial({ map: concreteTex(), color: 0xb9ab98, roughness: 0.95 });
  const paint = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const signMats = new Map();
  const signMat = (tex) => {
    if (!signMats.has(tex)) signMats.set(tex, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.45 }));
    return signMats.get(tex);
  };
  // geometries
  const post = (() => {
    const pole = new THREE.CylinderGeometry(0.075, 0.11, 7.6, 8);
    pole.translate(0, 3.8, 0);
    const arm = new THREE.CylinderGeometry(0.045, 0.045, 1.9, 6);
    arm.rotateX(Math.PI / 2);
    arm.translate(0, 7.45, 0.9);
    const head = new THREE.BoxGeometry(0.36, 0.14, 0.75);
    head.translate(0, 7.45, 1.95);
    return mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), head.toNonIndexed()]);
  })();
  const lens = new THREE.PlaneGeometry(0.28, 0.62);
  lens.rotateX(Math.PI / 2);
  lens.translate(0, 7.37, 1.95);
  const signPole = new THREE.CylinderGeometry(0.035, 0.035, 2.7, 6);
  signPole.translate(0, 1.35, 0);
  const signFace = new THREE.PlaneGeometry(0.75, 0.75);
  signFace.translate(0, 2.35, 0.05);
  const speedFaceUS = new THREE.PlaneGeometry(0.62, 0.78);
  speedFaceUS.translate(0, 2.2, 0.05);
  const sigPole = new THREE.CylinderGeometry(0.11, 0.14, 6.2, 8);
  sigPole.translate(0, 3.1, 0);
  const sigArm = new THREE.CylinderGeometry(0.06, 0.08, 1, 6); // unit length along +x
  sigArm.rotateZ(Math.PI / 2);
  sigArm.translate(0.5, 0, 0);
  const sigHead = new THREE.BoxGeometry(0.34, 1.0, 0.26);
  const bulb = new THREE.CircleGeometry(0.1, 10);
  const hyd = (() => {
    const parts = [];
    const add = (g, c) => {
      const n = g.toNonIndexed();
      const col = new Float32Array(n.attributes.position.count * 3);
      for (let i = 0; i < col.length; i += 3) col.set(c, i);
      n.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(n);
    };
    const red = [0.75, 0.08, 0.06], cap = [0.85, 0.7, 0.1];
    const b = new THREE.CylinderGeometry(0.13, 0.15, 0.62, 10);
    b.translate(0, 0.31, 0);
    add(b, red);
    const t = new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    t.translate(0, 0.62, 0);
    add(t, cap);
    const n1 = new THREE.CylinderGeometry(0.05, 0.05, 0.42, 8);
    n1.rotateZ(Math.PI / 2);
    n1.translate(0, 0.45, 0);
    add(n1, red);
    const n2 = new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8);
    n2.rotateX(Math.PI / 2);
    n2.translate(0, 0.42, 0.15);
    add(n2, cap);
    return mergeGeometries(parts);
  })();
  const bench = (() => {
    const s = new THREE.BoxGeometry(1.6, 0.06, 0.42);
    s.translate(0, 0.45, 0);
    const b = new THREE.BoxGeometry(1.6, 0.4, 0.05);
    b.translate(0, 0.72, -0.2);
    const l1 = new THREE.BoxGeometry(0.06, 0.45, 0.4);
    l1.translate(-0.7, 0.22, 0);
    const l2 = l1.clone();
    l2.translate(1.4, 0, 0);
    return mergeGeometries([s, b, l1, l2].map((g) => g.toNonIndexed()));
  })();
  const bin = new THREE.CylinderGeometry(0.28, 0.25, 0.9, 10);
  bin.translate(0, 0.45, 0);
  const box = new THREE.BoxGeometry(0.5, 1.1, 0.45);
  box.translate(0, 0.55, 0);
  K = { metal, darkMetal, lampLens, signalHead, lampBulb, hydrant, wood, stone, paint, signMat, post, lens, signPole, signFace, speedFaceUS, sigPole, sigArm, sigHead, bulb, hyd, bench, bin, box };
  return K;
}
export function lampMaterial() {
  return kit().lampLens;
}

const perp = (u) => [-u[1], u[0]];

export function buildProps(ctx) {
  const { net, edges, nodes, heightAt, rules, quality, realNodes, driveways, canPlace, tileKey, barriers, parkingLots, speedUnits } = ctx;
  const k = kit();
  const group = new THREE.Group();
  const colliders = { segs: [], circles: [], carSegs: [] };
  const lamps = []; // world positions of lamp heads
  const signals = [];
  const side = rules.leftHand ? -1 : 1;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), p3 = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const inst = (geo, mat, list, cat, name, cast = true) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(yAxis, t.rot);
      p3.set(t.x, t.y, t.z);
      m4.compose(p3, q, t.scale || s1);
      im.setMatrixAt(i, m4);
    });
    im.castShadow = cast;
    im.receiveShadow = true;
    im.userData.dataCat = cat;
    im.name = name;
    im.computeBoundingSphere();
    group.add(im);
    return im;
  };
  const rotTo = (dx, dz) => Math.atan2(dx, dz); // rotation about Y so local +z points along (dx,dz)

  // ---------- street lamps ----------
  const realLamps = realNodes.filter((n) => n.tags.highway === 'street_lamp');
  const lampList = { real: [], gen: [] };
  for (const n of realLamps) {
    const ne = net.nearestEdge(n.x, n.z, 25);
    let rot = 0;
    if (ne) rot = rotTo(ne.x - n.x, ne.z - n.z);
    const y = heightAt(n.x, n.z) + 0.15;
    lampList.real.push({ x: n.x, y, z: n.z, rot });
    colliders.circles.push([n.x, n.z, 0.15]);
  }
  for (const e of edges) {
    if (!e.urban || e.kind === 'service' || e.len < 20) continue;
    const spacing = e.rank >= 6 ? 32 : 40;
    let i = 0;
    for (let s = e.setA + 10 + (e.seed % 15); s < e.len - e.setB - 6; s += spacing, i++) {
      const sg = i % 2 ? 1 : -1;
      if (!(sg > 0 ? e.sw.r || e.curbs : e.sw.l || e.curbs)) continue;
      const f = net.frameAt(e, s);
      const rx = -f.tz * sg, rz = f.tx * sg;
      const off = e.hw + (e.sw[sg > 0 ? 'r' : 'l'] && e.verge > 0.6 ? e.verge * 0.5 + 0.1 : 0.5);
      const x = f.x + rx * off, z = f.z + rz * off;
      if (realLamps.some((n) => Math.abs(n.x - x) < 20 && Math.abs(n.z - z) < 20)) continue;
      if (!canPlace(x, z, 0.4, true)) continue;
      lampList.gen.push({ x, y: heightAt(x, z) + 0.15, z, rot: rotTo(-rx, -rz) });
      colliders.circles.push([x, z, 0.15]);
    }
  }
  for (const cat of ['real', 'gen']) {
    const L = lampList[cat];
    inst(k.post, k.metal, L, cat, 'lamps');
    inst(k.lens, k.lampLens, L, cat, 'lamp-lens', false);
    for (const t of L) {
      lamps.push([t.x + Math.sin(t.rot) * 1.95, t.y + 7.3, t.z + Math.cos(t.rot) * 1.95]);
    }
  }

  // ---------- traffic lights at signalised junctions ----------
  const poles = [], arms = [], heads = [], bulbs = [];
  for (const N of nodes) {
    if (!N.signal || N.ends.length < 3) continue;
    for (const en of N.ends) {
      const e = en.e;
      const u = en.u;
      const p = perp(u);
      // incoming traffic travels along -u; its right-hand side is -perp(u)
      const rs = -side;
      const d = en.set + 1.2;
      const px = N.x + u[0] * d + p[0] * rs * (e.hw + 0.9), pz = N.z + u[1] * d + p[1] * rs * (e.hw + 0.9);
      const y = heightAt(px, pz) + 0.15;
      const face = Math.atan2(u[0], u[1]); // face +u (toward oncoming traffic)
      poles.push({ x: px, y, z: pz, rot: face });
      colliders.circles.push([px, pz, 0.2]);
      // mast arm over the approach lanes
      const incomingDir = -1; // relative
      const armLen = Math.min(e.hw + 0.6, 7.5);
      const ax = -p[0] * rs, az = -p[1] * rs; // from pole toward road centre
      arms.push({ x: px, y: y + 5.9, z: pz, rot: Math.atan2(-az, ax), scale: new THREE.Vector3(armLen, 1, 1) });
      const headsAt = [armLen * 0.55, armLen * 0.95, 0];
      for (let h = 0; h < headsAt.length; h++) {
        const o = headsAt[h];
        const hx = px + ax * o, hz = pz + az * o, hy = h === 2 ? y + 3.0 : y + 5.25;
        heads.push({ x: hx, y: hy, z: hz, rot: face });
        const base = bulbs.length;
        for (let b = 0; b < 3; b++) bulbs.push({ x: hx + u[0] * 0.14, y: hy + 0.3 - b * 0.3, z: hz + u[1] * 0.14, rot: face });
        signals.push({ node: N, group: en.group ?? 0, base, state: '' });
      }
      void incomingDir;
    }
  }
  inst(k.sigPole, k.darkMetal, poles, 'real', 'signal-poles');
  inst(k.sigArm, k.darkMetal, arms, 'real', 'signal-arms');
  inst(k.sigHead, k.signalHead, heads, 'real', 'signal-heads');
  let bulbIM = null;
  if (bulbs.length) {
    bulbIM = inst(k.bulb, k.lampBulb, bulbs, 'real', 'signal-bulbs', false);
    const c = new THREE.Color(0.1, 0.1, 0.1);
    for (let i = 0; i < bulbs.length; i++) bulbIM.setColorAt(i, c);
  }

  // ---------- signs ----------
  const signsByTex = new Map();
  const addSign = (tex, geo, x, z, rot, cat) => {
    const key = tex.uuid + geo.uuid;
    if (!signsByTex.has(key)) signsByTex.set(key, { tex, geo, list: [] });
    const y = heightAt(x, z) + 0.15;
    signsByTex.get(key).list.push({ x, y, z, rot, cat });
    colliders.circles.push([x, z, 0.08]);
  };
  const signPoles = [];
  for (const e of edges) {
    for (const [ctrl, atB] of [[e.ctrlA, false], [e.ctrlB, true]]) {
      if (!ctrl || ctrl.signal || !(ctrl.stop || ctrl.giveWay)) continue;
      const en = atB ? e.endB : e.endA;
      const N = en.node;
      if (N.ends.length < 3) continue;
      const u = en.u, p = perp(u), rs = -side;
      const d = en.set + 1.0;
      const x = N.x + u[0] * d + p[0] * rs * (e.hw + 0.6), z = N.z + u[1] * d + p[1] * rs * (e.hw + 0.6);
      const tex = ctrl.stop ? stopSignTex() : yieldSignTex(rules.usSigns);
      addSign(tex, k.signFace, x, z, Math.atan2(u[0], u[1]), 'real');
      signPoles.push({ x, y: heightAt(x, z) + 0.15, z, rot: 0, cat: 'real' });
    }
    // speed limit sign near the start of tagged roads
    if (e.speedTagged && e.len > 60) {
      const kmh = e.speed * 3.6;
      const val = speedUnits === 'mph' ? Math.round(kmh / 1.609 / 5) * 5 : Math.round(kmh / 5) * 5;
      const tex = speedSignTex(val, rules.usSigns, speedUnits);
      for (const dir of [1, -1]) {
        if (e.oneway && dir < 0) continue;
        const s = dir > 0 ? e.setA + 12 : e.len - e.setB - 12;
        if (s < 5 || s > e.len - 5) continue;
        const f = net.frameAt(e, s);
        // drive-side right of travel direction
        const travelRight = dir > 0 ? side : -side;
        const rx = -f.tz * travelRight, rz = f.tx * travelRight;
        const x = f.x + rx * (e.hw + 0.7), z = f.z + rz * (e.hw + 0.7);
        if (!canPlace(x, z, 0.3, true)) continue;
        addSign(tex, rules.usSigns ? k.speedFaceUS : k.signFace, x, z, Math.atan2(-f.tx * dir, -f.tz * dir), 'real');
        signPoles.push({ x, y: heightAt(x, z) + 0.15, z, rot: 0, cat: 'real' });
      }
    }
  }
  for (const { tex, geo, list } of signsByTex.values()) {
    const real = list.filter((t) => t.cat === 'real');
    inst(geo, k.signMat(tex), real, 'real', 'sign');
  }
  inst(k.signPole, k.metal, signPoles, 'real', 'sign-poles');

  // street name signs (real names, generated placement)
  let nameCount = 0;
  const blade = new THREE.PlaneGeometry(1.1, 0.2);
  for (const N of nodes) {
    if (N.ends.length < 3 || nameCount > 40) continue;
    const named = [];
    for (const en of N.ends) if (en.e.name && !named.some((x) => x.e.name === en.e.name)) named.push(en);
    if (!named.length) continue;
    const c = N.corners.find((cc) => cc.center) || N.corners[0];
    if (!c) continue;
    let x, z;
    if (c.center) {
      const dx = c.center[0] - N.x, dz = c.center[1] - N.z;
      const L = Math.hypot(dx, dz) || 1;
      const r = c.r;
      x = c.center[0] - (dx / L) * (r - 0.7);
      z = c.center[1] - (dz / L) * (r - 0.7);
    } else continue;
    if (!canPlace(x, z, 0.3, true)) continue;
    const y = heightAt(x, z) + 0.15;
    const pole = new THREE.Mesh(k.signPole, k.metal);
    pole.position.set(x, y + 0.4, z);
    pole.castShadow = true;
    pole.userData.dataCat = 'gen';
    group.add(pole);
    named.slice(0, 2).forEach((en, i) => {
      const m = new THREE.Mesh(blade, k.signMat(streetNameTex(en.e.name, rules.usSigns)));
      m.position.set(x, y + 3.0 + i * 0.24, z);
      m.rotation.y = Math.atan2(en.u[0], en.u[1]) + Math.PI / 2;
      m.userData.dataCat = 'real';
      group.add(m);
    });
    colliders.circles.push([x, z, 0.08]);
    nameCount++;
  }

  // ---------- hydrants, benches, bins, post boxes ----------
  const hyd = { real: [], gen: [] };
  for (const n of realNodes) {
    const t = n.tags;
    const y = heightAt(n.x, n.z) + 0.12;
    if (t.emergency === 'fire_hydrant') {
      if (t['fire_hydrant:type'] && t['fire_hydrant:type'] !== 'pillar') continue;
      hyd.real.push({ x: n.x, y, z: n.z, rot: 0 });
      colliders.circles.push([n.x, n.z, 0.2]);
    }
  }
  if (rules.wideSuburbs || rules.usSigns) {
    for (const e of edges) {
      if (!e.urban || e.kind !== 'residential' || e.len < 60) continue;
      const sg = e.seed % 2 ? 1 : -1;
      for (let s = e.setA + 25; s < e.len - e.setB - 10; s += 110) {
        const f = net.frameAt(e, s);
        const rx = -f.tz * sg, rz = f.tx * sg;
        const off = e.hw + (e.verge > 0.6 ? e.verge * 0.6 : 0.5);
        const x = f.x + rx * off, z = f.z + rz * off;
        if (hyd.real.some((h) => Math.abs(h.x - x) < 40 && Math.abs(h.z - z) < 40)) continue;
        if (!canPlace(x, z, 0.4, true)) continue;
        hyd.gen.push({ x, y: heightAt(x, z) + 0.15, z, rot: Math.atan2(rx, rz) });
        colliders.circles.push([x, z, 0.2]);
      }
    }
  }
  inst(k.hyd, k.hydrant, hyd.real, 'real', 'hydrants');
  inst(k.hyd, k.hydrant, hyd.gen, 'gen', 'hydrants-gen');
  const benches = [], bins = [], boxes = [];
  for (const n of realNodes) {
    const a = n.tags.amenity;
    if (!a) continue;
    const ne = net.nearestEdge(n.x, n.z, 20);
    const rot = ne ? rotTo(ne.x - n.x, ne.z - n.z) : 0;
    const t = { x: n.x, y: heightAt(n.x, n.z) + 0.15, z: n.z, rot };
    if (a === 'bench') benches.push(t);
    else if (a === 'waste_basket') bins.push(t);
    else if (a === 'post_box') boxes.push(t);
  }
  inst(k.bench, k.wood, benches, 'real', 'benches');
  inst(k.bin, k.darkMetal, bins, 'real', 'bins');
  const pbMat = new THREE.MeshStandardMaterial({ color: rules.usSigns ? 0x1f3f8a : 0xb3121a, roughness: 0.5 });
  inst(k.box, pbMat, boxes, 'real', 'postboxes');

  // ---------- fences and walls (real) ----------
  const fenceB = new GeoBuf({ uv: true }), wallB = new GeoBuf({ uv: true });
  for (const b of barriers) {
    const t = b.tags.barrier;
    const isWall = t === 'wall' || t === 'retaining_wall';
    if (t === 'hedge') continue; // hedges are planted by nature
    const G = isWall ? wallB : fenceB;
    const H = parseFloat(b.tags.height) || (isWall ? 1.4 : t === 'guard_rail' ? 0.75 : 1.5);
    const th = isWall ? 0.25 : 0.06;
    for (let i = 0; i < b.pts.length - 1; i++) {
      const a = b.pts[i], c = b.pts[i + 1];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 0.1) continue;
      const nx = (-(c[1] - a[1]) / L) * th, nz = ((c[0] - a[0]) / L) * th;
      const ha = heightAt(a[0], a[1]), hc = heightAt(c[0], c[1]);
      for (const sg of [1, -1]) {
        const i0 = G.v(a[0] + nx * sg, ha - 0.3, a[1] + nz * sg, nx * sg, 0, nz * sg, 0, 0);
        const i1 = G.v(c[0] + nx * sg, hc - 0.3, c[1] + nz * sg, nx * sg, 0, nz * sg, L / 2, 0);
        const i2 = G.v(c[0] + nx * sg, hc + H, c[1] + nz * sg, nx * sg, 0, nz * sg, L / 2, H / 2);
        const i3 = G.v(a[0] + nx * sg, ha + H, a[1] + nz * sg, nx * sg, 0, nz * sg, 0, H / 2);
        const dx = c[0] - a[0], dz = c[1] - a[1];
        if (-dz * nx * sg + dx * nz * sg >= 0) { G.tri(i0, i1, i3); G.tri(i1, i2, i3); }
        else { G.tri(i0, i3, i1); G.tri(i1, i3, i2); }
      }
      const t0 = G.v(a[0] + nx, ha + H, a[1] + nz), t1 = G.v(c[0] + nx, hc + H, c[1] + nz), t2 = G.v(c[0] - nx, hc + H, c[1] - nz), t3 = G.v(a[0] - nx, ha + H, a[1] - nz);
      G.quadUp(t0, t1, t2, t3);
      colliders.segs.push([a[0], a[1], c[0], c[1]]);
    }
  }
  const addB = (buf, mat, name) => {
    if (buf.empty) return;
    const m = new THREE.Mesh(buf.build(false), mat);
    m.castShadow = m.receiveShadow = true;
    m.name = name;
    m.userData.dataCat = 'real';
    group.add(m);
  };
  addB(fenceB, k.wood, 'fences');
  addB(wallB, k.stone, 'walls');

  // ---------- parked cars + parking stalls (generated) ----------
  const pk = parkedCarKit();
  const cars = pk.types.map(() => []);
  const rnd = mulberry32(idSeed(tileKey.length * 977 + tileKey.charCodeAt(0), 9));
  const density = quality.parked;
  const carCol = new THREE.Color();
  const palette = ['#e8e8e8', '#1c1c1e', '#8e9196', '#b7babd', '#2d3d5c', '#7a1f1f', '#355e3b', '#c9c2b2', '#3a5f8a', '#5a5a5a', '#f0f0f0', '#202a33', '#9c2a2a', '#d9d4c7'];
  const placeCar = (x, z, heading, cat) => {
    const ti = Math.floor(rnd() * pk.types.length);
    carCol.set(palette[Math.floor(rnd() * palette.length)]);
    const y = heightAt(x, z);
    cars[ti].push({ x, y, z, rot: heading, col: carCol.clone(), cat });
    const T = pk.types[ti];
    const ux = Math.sin(heading), uz = Math.cos(heading);
    const hl = T.len / 2, hw = T.width / 2;
    const c = [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].map(([a, b]) => [x + uz * a + ux * b, z - ux * a + uz * b]);
    for (let i = 0; i < 4; i++) colliders.carSegs.push([c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]]);
  };
  for (const e of edges) {
    for (const sideKey of ['r', 'l']) {
      if (!e.park[sideKey]) continue;
      const sg = sideKey === 'r' ? 1 : -1;
      // cars on edge-right face along the edge for RHT; reversed for LHT
      const faceDir = sg * side > 0 ? 1 : -1;
      for (let s = e.setA + 9; s < e.len - e.setB - 9; s += 6.3) {
        if (rnd() > density) continue;
        if (e.crossings.some((c) => Math.abs(c.s - s) < 8)) continue;
        const f = net.frameAt(e, s);
        const rx = -f.tz * sg, rz = f.tx * sg;
        const x = f.x + rx * (e.hw - 1.15), z = f.z + rz * (e.hw - 1.15);
        if (driveways.some((d) => Math.hypot(d.rx - x, d.rz - z) < 5.5)) continue;
        if (!canPlace(x, z, 1.0, false)) continue;
        placeCar(x, z, Math.atan2(f.tx * faceDir, f.tz * faceDir), 'gen');
      }
    }
  }
  const stallB = new GeoBuf({ uv: false });
  for (const lot of parkingLots) {
    const ring = lot.ring;
    const mr = minAreaRect(ring);
    if (!mr || mr.hu < 6 || mr.hv < 5) continue;
    const { cx, cz, ux, uz } = mr;
    const vx = -uz, vz = ux;
    // rows across the short axis: [stall 5.2][aisle 6.4][stall 5.2] modules of 16.8
    for (let v = -mr.hv + 2.6; v < mr.hv - 2.6; v += 16.8) {
      for (const rowOff of [0, 11.6]) {
        const rv = v + rowOff;
        if (rv > mr.hv - 2.6) continue;
        for (let u = -mr.hu + 1.3; u < mr.hu - 1.3; u += 2.6) {
          const x = cx + ux * u + vx * rv, z = cz + uz * u + vz * rv;
          if (!pointInPoly(x, z, ring) || !canPlace(x, z, 2.3, false)) continue;
          // stall line (along v) at u - 1.3
          const lx = cx + ux * (u - 1.3) + vx * rv, lz = cz + uz * (u - 1.3) + vz * rv;
          const y = heightAt(lx, lz) + 0.035;
          const a0 = [lx - vx * 2.5 - ux * 0.06, lz - vz * 2.5 - uz * 0.06], a1 = [lx + vx * 2.5 - ux * 0.06, lz + vz * 2.5 - uz * 0.06];
          const b1 = [lx + vx * 2.5 + ux * 0.06, lz + vz * 2.5 + uz * 0.06], b0 = [lx - vx * 2.5 + ux * 0.06, lz - vz * 2.5 + uz * 0.06];
          const ids = [a0, a1, b1, b0].map((p) => stallB.v(p[0], y, p[1]));
          stallB.quadUp(ids[0], ids[1], ids[2], ids[3]);
          if (rnd() < quality.parked + 0.15) placeCar(x, z, Math.atan2(vx, vz) + (rowOff ? Math.PI : 0), 'gen');
        }
      }
    }
  }
  if (!stallB.empty) {
    const m = new THREE.Mesh(stallB.build(false), k.paint);
    m.userData.dataCat = 'gen';
    m.receiveShadow = true;
    m.renderOrder = 1;
    group.add(m);
  }
  pk.types.forEach((T, i) => {
    const list = cars[i];
    if (!list.length) return;
    const im = inst(T.geo, pk.mat, list, 'gen', 'parked-cars');
    list.forEach((c, j) => im.setColorAt(j, c.col));
  });

  return { group, colliders, lamps, signals, bulbIM };
}

// Update bulb colours for a tile's signals.
const LIT = { R: new THREE.Color(4, 0.25, 0.12), Y: new THREE.Color(4, 2.4, 0.2), G: new THREE.Color(0.2, 3.6, 1.2) };
const DIM = [new THREE.Color(0.18, 0.03, 0.02), new THREE.Color(0.18, 0.13, 0.02), new THREE.Color(0.02, 0.15, 0.06)];
export function updateSignals(props, net, time) {
  if (!props.bulbIM) return;
  let dirty = false;
  for (const s of props.signals) {
    const st = net.signalState(s.node, s.group, time);
    if (st === s.state) continue;
    s.state = st;
    dirty = true;
    props.bulbIM.setColorAt(s.base, st === 'R' ? LIT.R : DIM[0]);
    props.bulbIM.setColorAt(s.base + 1, st === 'Y' ? LIT.Y : DIM[1]);
    props.bulbIM.setColorAt(s.base + 2, st === 'G' ? LIT.G : DIM[2]);
  }
  if (dirty) props.bulbIM.instanceColor.needsUpdate = true;
}
