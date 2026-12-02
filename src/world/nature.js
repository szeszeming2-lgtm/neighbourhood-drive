// Trees, bushes, hedges and water.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { canopyTex, barkTex, leafCardTex, waterNormalTex } from './textures.js';
import { mulberry32, makeNoise2 } from '../util.js';
import { GeoBuf } from './geobuf.js';

const noise3 = (() => {
  const n = makeNoise2(777, 64);
  return (x, y, z) => (n(x * 1.7 + z * 0.9, y * 1.7) + n(z * 1.3 - y * 0.6 + 11, x * 1.1)) * 0.5;
})();

function blob(r, detail, cx, cy, cz, amp, sx = 1, sy = 1, sz = 1) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    const d = (noise3(v.x * 0.9 + cx, v.y * 0.9 + cy, v.z * 0.9 + cz) - 0.5) * amp * r;
    v.addScaledVector(n, d);
    p.setXYZ(i, v.x * sx + cx, v.y * sy + cy, v.z * sz + cz);
  }
  return g;
}
function finishCanopy(parts, yMin, yMax, ao = true) {
  const g = mergeGeometries(parts);
  g.computeVertexNormals();
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = Math.min(1, Math.max(0, (y - yMin) / (yMax - yMin)));
    const k = ao ? 0.45 + 0.55 * Math.pow(t, 0.7) : 1;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    uv[i * 2] = (x + z * 0.7) * 0.9;
    uv[i * 2 + 1] = y * 0.9 + (x - z) * 0.3;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
function trunk(h, r0, r1, branches, seed) {
  const r = mulberry32(seed);
  const parts = [];
  const t = new THREE.CylinderGeometry(r1, r0, h, 8, 3);
  t.translate(0, h / 2, 0);
  parts.push(t);
  for (let i = 0; i < branches; i++) {
    const L = h * (0.45 + r() * 0.3);
    const b = new THREE.CylinderGeometry(r1 * 0.35, r1 * 0.7, L, 5, 1);
    b.translate(0, L / 2, 0);
    b.rotateZ(0.5 + r() * 0.5);
    b.rotateY(r() * Math.PI * 2);
    b.translate(0, h * (0.75 + r() * 0.2), 0);
    parts.push(b);
  }
  return mergeGeometries(parts.map((q) => q.toNonIndexed()));
}
function leafCards(clusters, n, size, seed) {
  const r = mulberry32(seed);
  const G = new GeoBuf();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const c = clusters[Math.floor(r() * clusters.length)];
    const dir = new THREE.Vector3(r() * 2 - 1, r() * 1.6 - 0.5, r() * 2 - 1).normalize();
    const pos = new THREE.Vector3(c.x, c.y, c.z).addScaledVector(dir, c.r * (0.75 + r() * 0.3));
    e.set(r() * Math.PI, r() * Math.PI * 2, r() * Math.PI);
    q.setFromEuler(e);
    const s = size * (0.7 + r() * 0.6);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const idx = corners.map(([a, b]) => {
      v.set(a * s * 0.5, b * s * 0.5, 0).applyQuaternion(q).add(pos);
      // normals point outward from canopy centre for nicer lighting
      return G.v(v.x, v.y, v.z, dir.x, dir.y + 0.3, dir.z, (a + 1) / 2, (b + 1) / 2);
    });
    G.tri(idx[0], idx[1], idx[2]);
    G.tri(idx[0], idx[2], idx[3]);
  }
  return G.build(false);
}

export class TreeKit {
  constructor(quality, season = 'summer') {
    this.q = quality;
    this.season = season;
    const bark = new THREE.MeshStandardMaterial({ map: barkTex(), roughness: 0.95, color: 0xb8a898 });
    const leaf = new THREE.MeshStandardMaterial({ map: canopyTex(), vertexColors: true, roughness: 0.85, color: 0xffffff });
    const card = new THREE.MeshStandardMaterial({ map: leafCardTex(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8, color: 0xffffff });
    const cardDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafCardTex(), alphaTest: 0.45 });
    this.mats = { bark, leaf, card, cardDepth };
    const det = quality.treeDetail;
    this.variants = {};
    // broad round tree
    const mk = (name, seed, trunkH, trunkR, crownY, crownR, spread, nClusters, stretchY = 1) => {
      const r = mulberry32(seed);
      const clusters = [];
      for (let i = 0; i < nClusters; i++) {
        const a = r() * Math.PI * 2, d = (i === 0 ? 0 : 0.45 + r() * 0.55) * spread;
        clusters.push({ x: Math.cos(a) * d, y: crownY + (r() - 0.35) * crownR * 0.8 * stretchY, z: Math.sin(a) * d, r: crownR * (0.55 + r() * 0.35) });
      }
      const parts = clusters.map((c, i) => blob(c.r, det, c.x, c.y, c.z, 0.55, 1, stretchY * 0.92, 1));
      const yMin = crownY - crownR * 1.2, yMax = crownY + crownR * 1.1;
      this.variants[name] = {
        trunk: trunk(trunkH + crownR * 0.6, trunkR, trunkR * 0.6, 3, seed + 1),
        crown: finishCanopy(parts, yMin, yMax),
        cards: quality.leafCards ? leafCards(clusters, 90, crownR * 0.58, seed + 2) : null,
        radius: crownR + spread,
        trunkR,
      };
    };
    mk('oak', 11, 3.2, 0.32, 6.6, 2.9, 2.4, 7, 0.95);
    mk('maple', 22, 2.6, 0.26, 5.4, 2.6, 1.6, 6, 1.05);
    mk('small', 33, 1.6, 0.14, 3.2, 1.45, 0.8, 4, 1);
    mk('bush', 44, 0, 0.01, 0.55, 0.62, 0.45, 3, 0.8);
    this.variants.bush.trunk = null;
    // conifer
    {
      const parts = [];
      const layers = 6;
      for (let i = 0; i < layers; i++) {
        const t = i / layers;
        const r = 2.6 * (1 - t) + 0.4;
        const c = new THREE.ConeGeometry(r, 3.2, 9, 1, false);
        c.deleteAttribute('uv');
        c.deleteAttribute('normal');
        const g = mergeVertices(c);
        const p = g.attributes.position;
        for (let k = 0; k < p.count; k++) {
          const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
          const d = (noise3(x + i, y, z) - 0.5) * 0.5;
          p.setXYZ(k, x * (1 + d), y + 2.2 + i * 1.7, z * (1 + d));
        }
        parts.push(g);
      }
      this.variants.conifer = { trunk: trunk(3, 0.25, 0.15, 0, 5), crown: finishCanopy(parts, 1.5, 13), cards: null, radius: 2.8, trunkR: 0.25, dark: true };
    }
    // palm
    {
      const parts = [];
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const f = new THREE.PlaneGeometry(0.9, 3.6, 1, 4);
        const p = f.attributes.position;
        for (let k = 0; k < p.count; k++) {
          const y = p.getY(k) + 1.8;
          p.setXYZ(k, p.getX(k), -0.12 * y * y, y);
        }
        f.rotateX(-0.25);
        f.rotateY(a);
        f.translate(0, 8.6, 0);
        parts.push(f);
      }
      const cards = mergeGeometries(parts);
      cards.computeVertexNormals();
      const tr = trunk(8.8, 0.24, 0.18, 0, 7);
      this.variants.palm = { trunk: tr, crown: null, cards, radius: 3, trunkR: 0.24, palm: true };
    }
  }
  pick(lat, rnd, tags) {
    if (tags) {
      if (tags.leaf_type === 'needleleaved') return 'conifer';
      if (/palm|phoenix|washingtonia|cocos|arecaceae|syagrus|roystonea/i.test((tags.genus || '') + (tags.species || '') + (tags.taxon || ''))) return 'palm';
    }
    const a = Math.abs(lat);
    const v = rnd();
    if (a < 30 && v < 0.35) return 'palm';
    if (a > 45 && v < 0.25) return 'conifer';
    return v < 0.45 ? 'oak' : v < 0.85 ? 'maple' : 'small';
  }
  leafColor(variant, rnd, out) {
    let h = 0.25 + (rnd() - 0.5) * 0.06, s = 0.45 + rnd() * 0.2, l = 0.27 + rnd() * 0.1;
    if (variant === 'conifer') { h = 0.33; s = 0.35; l = 0.18 + rnd() * 0.05; }
    if (variant === 'bush') { l += 0.02; }
    if (this.season === 'autumn' && variant !== 'conifer' && variant !== 'palm') {
      const k = rnd();
      if (k < 0.75) { h = 0.03 + rnd() * 0.12; s = 0.7; l = 0.35 + rnd() * 0.1; }
    }
    return out.setHSL(h, s, l);
  }
  // items: [{v, x, y, z, s, rot, gen}]
  build(items, lat) {
    const group = new THREE.Group();
    const byKey = new Map();
    for (const it of items) {
      const k = it.v + (it.gen ? ':g' : ':r');
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(it);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const col = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    for (const [k, list] of byKey) {
      const [vn, g] = k.split(':');
      const V = this.variants[vn];
      const n = list.length;
      const parts = [];
      if (V.trunk) parts.push(['trunk', V.trunk, this.mats.bark]);
      if (V.crown) parts.push(['crown', V.crown, this.mats.leaf]);
      if (V.cards) parts.push(['cards', V.cards, this.mats.card]);
      for (const [name, geo, mat] of parts) {
        const im = new THREE.InstancedMesh(geo, mat, n);
        const rnd = mulberry32(n * 31 + vn.length);
        for (let i = 0; i < n; i++) {
          const it = list[i];
          q.setFromAxisAngle(up, it.rot);
          sc.set(it.s * (it.sx || 1), it.s * (it.sy || 1), it.s * (it.sx || 1));
          pos.set(it.x, it.y, it.z);
          m4.compose(pos, q, sc);
          im.setMatrixAt(i, m4);
          if (name !== 'trunk') {
            const r2 = mulberry32((it.x * 73856093) ^ (it.z * 19349663));
            this.leafColor(vn, r2, col);
            if (name === 'cards') col.multiplyScalar(1.15);
            im.setColorAt(i, col);
          }
        }
        im.castShadow = name !== 'cards' || this.q.shadowCards;
        im.receiveShadow = true;
        if (name === 'cards') im.customDepthMaterial = this.mats.cardDepth;
        im.userData.dataCat = g === 'g' ? 'gen' : 'real';
        im.name = 'trees-' + vn + '-' + name;
        im.computeBoundingSphere();
        group.add(im);
      }
    }
    return group;
  }
}

// ---------- water ----------
let waterMat = null;
export function waterMaterial() {
  if (waterMat) return waterMat;
  const nt = waterNormalTex();
  nt.repeat.set(1, 1);
  waterMat = new THREE.MeshStandardMaterial({
    color: 0x26404a, roughness: 0.06, metalness: 0.15, normalMap: nt, normalScale: new THREE.Vector2(0.35, 0.35), transparent: true, opacity: 0.94,
  });
  return waterMat;
}
export function buildWater(waters) {
  const G = new GeoBuf();
  for (const w of waters) {
    if (w.line) {
      let pl = -1, pr = -1;
      for (let i = 0; i < w.pts.length; i++) {
        const a = w.pts[Math.max(0, i - 1)], b = w.pts[Math.min(w.pts.length - 1, i + 1)];
        let tx = b[0] - a[0], tz = b[1] - a[1];
        const L = Math.hypot(tx, tz) || 1;
        tx /= L; tz /= L;
        const p = w.pts[i], hw = w.width / 2;
        const y = w.levelAt(p[0], p[1]);
        const l = G.v(p[0] + tz * hw, y, p[1] - tx * hw, 0, 1, 0, p[0] / 8, p[1] / 8);
        const r = G.v(p[0] - tz * hw, y, p[1] + tx * hw, 0, 1, 0, p[0] / 8, p[1] / 8);
        if (pl >= 0) G.quadUp(pl, pr, r, l);
        pl = l;
        pr = r;
      }
    } else {
      const contour = w.ring.map((p) => new THREE.Vector2(p[0], p[1]));
      const holes = (w.holes || []).map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      let tris = [];
      try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { tris = []; }
      const all = w.ring.concat(...(w.holes || []));
      const base = G.count;
      for (const p of all) G.v(p[0], w.level, p[1], 0, 1, 0, p[0] / 8, p[1] / 8);
      for (const t of tris) G.triUp(base + t[0], base + t[1], base + t[2]);
    }
  }
  if (G.empty) return null;
  const m = new THREE.Mesh(G.build(false), waterMaterial());
  m.receiveShadow = true;
  m.name = 'water';
  m.userData.dataCat = 'real';
  return m;
}
