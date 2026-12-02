// Builds road surface, kerbs, sidewalks and painted markings for a set of edges/junctions.
import * as THREE from 'three';
import { GeoBuf } from './geobuf.js';
import { asphaltTex, concreteTex, dirtTex } from './textures.js';

let MATS = null;
export function roadMaterials() {
  if (MATS) return MATS;
  const asphalt = new THREE.MeshStandardMaterial({ map: asphaltTex(), color: 0xffffff, roughness: 0.9, metalness: 0 });
  const concrete = new THREE.MeshStandardMaterial({ map: concreteTex(), color: 0xffffff, roughness: 0.86 });
  const dirt = new THREE.MeshStandardMaterial({ map: dirtTex(), roughness: 1 });
  const paint = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6,
  });
  const bridge = new THREE.MeshStandardMaterial({ map: concreteTex(), color: 0xc9c5bd, roughness: 0.9 });
  MATS = { asphalt, concrete, dirt, paint, bridge };
  return MATS;
}

const WHITE = [0.92, 0.92, 0.9];
const YELLOW = [0.95, 0.72, 0.12];

export function buildRoadMeshes(net, edges, nodes, heightAt, rules) {
  const asph = new GeoBuf();
  const dirt = new GeoBuf();
  const conc = new GeoBuf();
  const paint = new GeoBuf({ uv: false, color: true });
  const bridgeB = new GeoBuf();
  const UVS = 1 / 6;
  const hAt = (e, s, x, z) => net.edgeHeight(e, s, x, z, heightAt);

  // ---------- carriageway ribbons ----------
  for (const e of edges) {
    const S = net.strip(e, e.setA, e.len - e.setB, 4);
    if (S.length < 2) continue;
    const G = e.dirt ? dirt : asph;
    let prevL = -1, prevR = -1;
    for (const p of S) {
      const lx = p.x - p.rx * e.hw, lz = p.z - p.rz * e.hw;
      const rx = p.x + p.rx * e.hw, rz = p.z + p.rz * e.hw;
      const L = G.v(lx, hAt(e, p.s, lx, lz) + 0.05, lz, 0, 1, 0, lx * UVS, lz * UVS);
      const R = G.v(rx, hAt(e, p.s, rx, rz) + 0.05, rz, 0, 1, 0, rx * UVS, rz * UVS);
      if (prevL >= 0) G.quadUp(prevL, prevR, R, L);
      prevL = L;
      prevR = R;
    }
    if (e.bridge) buildBridge(net, e, S, bridgeB, heightAt);
  }
  // ---------- junction plates ----------
  for (const N of nodes) {
    if (N.poly) {
      const contour = N.poly.map((p) => new THREE.Vector2(p[0], p[1]));
      let tris;
      try {
        tris = THREE.ShapeUtils.triangulateShape(contour, []);
      } catch (err) {
        tris = [];
      }
      const base = asph.count;
      for (const p of N.poly) asph.v(p[0], heightAt(p[0], p[1]) + 0.05, p[1], 0, 1, 0, p[0] * UVS, p[1] * UVS);
      for (const t of tris) asph.triUp(base + t[0], base + t[1], base + t[2]);
    } else if (N.turning && N.ends.length === 1) {
      const e = N.ends[0].e;
      const R = Math.max(e.hw + 2.5, 8);
      const c = asph.v(N.x, N.h + 0.049, N.z, 0, 1, 0, N.x * UVS, N.z * UVS);
      const k = 24;
      const first = asph.count;
      for (let i = 0; i < k; i++) {
        const a = (i / k) * Math.PI * 2;
        const x = N.x + Math.cos(a) * R, z = N.z + Math.sin(a) * R;
        asph.v(x, heightAt(x, z) + 0.049, z, 0, 1, 0, x * UVS, z * UVS);
      }
      for (let i = 0; i < k; i++) asph.triUp(c, first + i, first + ((i + 1) % k));
    }
  }

  // ---------- kerbs + sidewalks ----------
  for (const e of edges) {
    if (e.bridge) continue;
    for (const side of ['R', 'L']) {
      const has = e.sw[side === 'R' ? 'r' : 'l'];
      if (!has && !e.curbs) continue;
      const s0 = side === 'R' ? e.curbA.R : e.curbA.L;
      const s1 = e.len - (side === 'R' ? e.curbB.R : e.curbB.L);
      if (s1 - s0 < 0.3) continue;
      const S = net.strip(e, s0, s1, 4);
      const sg = side === 'R' ? 1 : -1;
      kerbStrip(conc, S, e, sg, has, heightAt);
    }
  }
  // corner bands
  for (const N of nodes) {
    if (!N.corners) continue;
    for (const c of N.corners) {
      if (!c.arc || !c.center) continue;
      const A = c.A, B = c.B;
      const sideA = A.atStart ? 'r' : 'l', sideB = B.atStart ? 'l' : 'r';
      const swA = A.e.sw[sideA], swB = B.e.sw[sideB];
      const curbs = (A.e.curbs || swA) && (B.e.curbs || swB);
      if (!curbs || A.e.bridge || B.e.bridge) continue;
      const verge = (A.e.verge + B.e.verge) / 2, swW = (A.e.swW + B.e.swW) / 2;
      cornerBand(conc, c, swA && swB, verge, swW, heightAt);
    }
  }

  // ---------- painted markings ----------
  for (const e of edges) if (e.markings) paintEdge(net, e, paint, rules, heightAt);

  const M = roadMaterials();
  const group = new THREE.Group();
  const add = (buf, mat, name, normals) => {
    if (buf.empty) return null;
    const m = new THREE.Mesh(buf.build(normals), mat);
    m.name = name;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
    return m;
  };
  add(asph, M.asphalt, 'roads', true);
  add(dirt, M.dirt, 'dirtroads', true);
  add(conc, M.concrete, 'sidewalks', false);
  const pm = add(paint, M.paint, 'markings', false);
  if (pm) pm.renderOrder = 1;
  const bm = add(bridgeB, M.bridge, 'bridges', false);
  if (bm) bm.castShadow = true;
  return group;
}

// Kerb face + kerb top + (optional) sidewalk slab along a strip.
function kerbStrip(G, S, e, sg, hasSw, heightAt) {
  const hw = e.hw;
  const rows = []; // per sample: indices
  for (const p of S) {
    const nx = p.rx * sg, nz = p.rz * sg; // outward normal
    const off = (o) => [p.x + nx * o, p.z + nz * o];
    const h = heightAt(p.x + nx * hw, p.z + nz * hw);
    const u = p.s / 1.5;
    const r = {};
    // kerb face (vertical, facing road: normal = -n)
    const k0 = off(hw);
    r.f0 = G.v(k0[0], h + 0.03, k0[1], -nx, 0, -nz, u, 0);
    r.f1 = G.v(k0[0], h + 0.17, k0[1], -nx, 0, -nz, u, 0.1);
    // kerb top
    const k1 = off(hw + 0.18);
    r.t0 = G.v(k0[0], h + 0.17, k0[1], 0, 1, 0, u, 0.1);
    r.t1 = G.v(k1[0], h + 0.17, k1[1], 0, 1, 0, u, 0.22);
    if (hasSw) {
      const a = off(hw + e.verge), b = off(hw + e.verge + e.swW), b2 = off(hw + e.verge + e.swW + 0.02);
      const ha = heightAt(a[0], a[1]), hb = heightAt(b[0], b[1]);
      r.s0 = G.v(a[0], ha + 0.17, a[1], 0, 1, 0, u, 0);
      r.s1 = G.v(b[0], hb + 0.17, b[1], 0, 1, 0, u, e.swW / 1.5);
      // outer edge face
      r.o0 = G.v(b2[0], hb + 0.17, b2[1], nx, 0, nz, u, 0);
      r.o1 = G.v(b2[0], hb - 0.25, b2[1], nx, 0, nz, u, 0.2);
      if (e.verge > 0.25) {
        // inner edge face of slab facing the verge
        r.i0 = G.v(a[0], ha + 0.17, a[1], -nx, 0, -nz, u, 0);
        r.i1 = G.v(a[0], ha + 0.05, a[1], -nx, 0, -nz, u, 0.08);
      }
    }
    rows.push(r);
  }
  // Faces: wind so normals face the right way. For vertical faces use explicit order.
  const wall = (a0, a1, b0, b1, outward) => {
    // quad a0(bottom) a1(top) b1(top) b0(bottom); pick winding by checking against outward normal
    const P = G.p;
    const ax = P[a0 * 3], az = P[a0 * 3 + 2], bx = P[b0 * 3], bz = P[b0 * 3 + 2];
    const dx = bx - ax, dz = bz - az;
    // (b0-a0) x (a1-a0) with a1-a0 = up => normal = (dz*1 - 0, ..) => n = (-dz? ) compute: (dx,0,dz) x (0,1,0) = (-dz, 0, dx)
    const nx = -dz, nz = dx;
    if (nx * outward[0] + nz * outward[1] >= 0) {
      G.tri(a0, b0, a1);
      G.tri(a1, b0, b1);
    } else {
      G.tri(a0, a1, b0);
      G.tri(a1, b1, b0);
    }
  };
  for (let i = 1; i < rows.length; i++) {
    const A = rows[i - 1], B = rows[i];
    const p = S[i];
    const out = [p.rx * sg, p.rz * sg];
    wall(A.f0, A.f1, B.f0, B.f1, [-out[0], -out[1]]);
    G.quadUp(A.t0, A.t1, B.t1, B.t0);
    if (A.s0 !== undefined) {
      G.quadUp(A.s0, A.s1, B.s1, B.s0);
      wall(A.o1, A.o0, B.o1, B.o0, out);
      if (A.i0 !== undefined) wall(A.i1, A.i0, B.i1, B.i0, [-out[0], -out[1]]);
    }
  }
}

function cornerBand(G, c, sidewalk, verge, swW, heightAt) {
  const C = c.center, r = c.r;
  const k = Math.max(3, c.arc.length + 1);
  const rings = [];
  for (let i = 0; i <= k; i++) {
    const a = c.a0 + (c.da * i) / k;
    const ca = Math.cos(a), sa = Math.sin(a);
    const at = (rad) => [C[0] + ca * rad, C[1] + sa * rad];
    const p0 = at(r);
    const h = heightAt(p0[0], p0[1]);
    const u = (a * r) / 1.5;
    const R = {};
    // normal pointing away from centre (toward road)
    R.f0 = G.v(p0[0], h + 0.03, p0[1], ca, 0, sa, u, 0);
    R.f1 = G.v(p0[0], h + 0.17, p0[1], ca, 0, sa, u, 0.1);
    const p1 = at(Math.max(0, r - 0.18));
    R.t0 = G.v(p0[0], h + 0.17, p0[1], 0, 1, 0, u, 0.1);
    R.t1 = G.v(p1[0], h + 0.17, p1[1], 0, 1, 0, u, 0.22);
    if (sidewalk) {
      const ri = Math.max(0, r - verge), ro = Math.max(0, r - verge - swW);
      const a1 = at(ri), b1 = at(ro);
      R.s0 = G.v(a1[0], heightAt(a1[0], a1[1]) + 0.17, a1[1], 0, 1, 0, a1[0] / 1.5, a1[1] / 1.5);
      R.s1 = G.v(b1[0], heightAt(b1[0], b1[1]) + 0.17, b1[1], 0, 1, 0, b1[0] / 1.5, b1[1] / 1.5);
    }
    rings.push(R);
  }
  for (let i = 1; i < rings.length; i++) {
    const A = rings[i - 1], B = rings[i];
    // kerb face: outward = away from centre; decide winding via triUp-like check on positions
    const P = G.p;
    const ax = P[A.f0 * 3], az = P[A.f0 * 3 + 2], bx = P[B.f0 * 3], bz = P[B.f0 * 3 + 2];
    const mx = (ax + bx) / 2 - C[0], mz = (az + bz) / 2 - C[1];
    const nx = -(bz - az), nz = bx - ax;
    if (nx * mx + nz * mz >= 0) {
      G.tri(A.f0, B.f0, A.f1);
      G.tri(A.f1, B.f0, B.f1);
    } else {
      G.tri(A.f0, A.f1, B.f0);
      G.tri(A.f1, B.f1, B.f0);
    }
    G.quadUp(A.t0, A.t1, B.t1, B.t0);
    if (A.s0 !== undefined) G.quadUp(A.s0, A.s1, B.s1, B.s0);
  }
}

function buildBridge(net, e, S, G, heightAt) {
  const hAt = (s) => net.edgeHeight(e, s, 0, 0, heightAt);
  const rows = [];
  for (const p of S) {
    const h = hAt(p.s);
    const L = [p.x - p.rx * (e.hw + 0.4), p.z - p.rz * (e.hw + 0.4)];
    const R = [p.x + p.rx * (e.hw + 0.4), p.z + p.rz * (e.hw + 0.4)];
    rows.push({ L, R, h, p });
  }
  for (let i = 1; i < rows.length; i++) {
    const A = rows[i - 1], B = rows[i];
    for (const side of ['L', 'R']) {
      const a = A[side], b = B[side];
      const a0 = G.v(a[0], A.h - 0.6, a[1]), a1 = G.v(a[0], A.h + 0.95, a[1]);
      const b0 = G.v(b[0], B.h - 0.6, b[1]), b1 = G.v(b[0], B.h + 0.95, b[1]);
      G.tri(a0, b0, a1);
      G.tri(a1, b0, b1);
      G.tri(a0, a1, b0);
      G.tri(a1, b1, b0);
    }
    // underside
    const u0 = G.v(A.L[0], A.h - 0.6, A.L[1], 0, -1, 0), u1 = G.v(A.R[0], A.h - 0.6, A.R[1], 0, -1, 0);
    const u2 = G.v(B.R[0], B.h - 0.6, B.R[1], 0, -1, 0), u3 = G.v(B.L[0], B.h - 0.6, B.L[1], 0, -1, 0);
    G.tri(u0, u1, u2);
    G.tri(u0, u2, u3);
    G.tri(u0, u2, u1);
    G.tri(u0, u3, u2);
  }
  // piers every ~18 m where the deck is well above ground
  for (let s = 9; s < e.len - 4; s += 18) {
    const f = net.frameAt(e, s);
    const h = hAt(s), g = heightAt(f.x, f.z);
    if (h - g < 2) continue;
    const w = 0.5, x = f.x, z = f.z;
    const corners = [[-w, -w], [w, -w], [w, w], [-w, w]];
    const top = [], bot = [];
    for (const [cx, cz] of corners) {
      top.push(G.v(x + cx, h - 0.6, z + cz));
      bot.push(G.v(x + cx, g - 0.5, z + cz));
    }
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      G.tri(bot[i], bot[j], top[i]);
      G.tri(top[i], bot[j], top[j]);
      G.tri(bot[i], top[i], bot[j]);
      G.tri(top[i], top[j], bot[j]);
    }
  }
}

// ---------- markings ----------
function paintEdge(net, e, G, rules, heightAt) {
  const s0 = e.setA + (e.a.ends.length >= 3 ? 0.8 : e.a.ends.length === 1 ? 2 : 0);
  const s1 = e.len - e.setB - (e.b.ends.length >= 3 ? 0.8 : e.b.ends.length === 1 ? 2 : 0);
  if (s1 - s0 < 2) return;
  const yellowC = rules.yellowCentre;
  const centreCol = yellowC ? YELLOW : WHITE;
  const k = e.kind;
  const twoWay = !e.oneway;
  const ctrlEnds = [];
  // crosswalk + stop line positions
  const zebra = [];
  for (const c of e.crossings) if (c.s > s0 + 1.5 && c.s < s1 - 1.5) zebra.push([c.s - 1.5, c.s + 1.5]);
  const sigA = e.ctrlA && e.ctrlA.signal, sigB = e.ctrlB && e.ctrlB.signal;
  let m0 = s0, m1 = s1;
  if (sigA && s1 - s0 > 12) { zebra.push([s0, s0 + 3]); m0 = s0 + 3.2; }
  if (sigB && s1 - s0 > 12) { zebra.push([s1 - 3, s1]); m1 = s1 - 3.2; }
  const stopA = e.ctrlA && (e.ctrlA.signal || e.ctrlA.stop) && e.a.ends.length >= 3;
  const stopB = e.ctrlB && (e.ctrlB.signal || e.ctrlB.stop) && e.b.ends.length >= 3;
  const lineEnd0 = stopA ? m0 + 1.6 : m0, lineEnd1 = stopB ? m1 - 1.6 : m1;
  const L = { e, G, heightAt, net };
  // centre line
  if (twoWay && e.hw >= 2.6) {
    if (yellowC) {
      if (e.rank >= 6) {
        stripe(L, lineEnd0, lineEnd1, -0.12, 0.11, centreCol);
        stripe(L, lineEnd0, lineEnd1, 0.12, 0.11, centreCol);
      } else if (k === 'residential' ? rules.wideSuburbs : true) {
        dashes(L, lineEnd0, lineEnd1, 0, 0.12, centreCol, 3, 6);
      }
    } else if (e.rank >= 4 || e.hw >= 3.2) {
      dashes(L, lineEnd0, lineEnd1, 0, 0.12, centreCol, e.rank >= 6 ? 6 : 3, e.rank >= 6 ? 3 : 6);
    }
  }
  // lane separators
  const lanesSep = (dir, n) => {
    for (let i = 1; i < n; i++) {
      const a = net.laneOffset(e, dir, i - 1), b = net.laneOffset(e, dir, i);
      dashes(L, lineEnd0, lineEnd1, (a + b) / 2, 0.12, WHITE, 3, 6);
    }
  };
  if (e.oneway) lanesSep(1, e.lanesF);
  else {
    lanesSep(1, e.lanesF);
    lanesSep(-1, e.lanesB);
  }
  // edge lines on major roads without parking
  if (e.rank >= 7 || e.oneway && e.rank >= 5) {
    if (!e.park.r) stripe(L, lineEnd0, lineEnd1, e.hw - 0.3, 0.12, WHITE);
    if (!e.park.l) stripe(L, lineEnd0, lineEnd1, -(e.hw - 0.3), 0.12, e.oneway && yellowC ? YELLOW : WHITE);
  }
  // stop lines (on the approach half)
  const side = rules.leftHand ? -1 : 1;
  if (stopB) {
    const s = m1 - 0.4;
    if (e.oneway) bar(L, s, -e.hw + 0.2, e.hw - 0.2, 0.45);
    else bar(L, s, side > 0 ? 0.15 : -e.hw + 0.2, side > 0 ? e.hw - 0.2 : -0.15, 0.45);
  }
  if (stopA && !e.oneway) {
    const s = m0 + 0.4;
    bar(L, s, side > 0 ? -e.hw + 0.2 : 0.15, side > 0 ? -0.15 : e.hw - 0.2, 0.45);
  }
  // zebra crossings
  for (const [a, b] of zebra) {
    for (let o = -e.hw + 0.5; o < e.hw - 0.3; o += 1.1) stripe(L, a, b, o + 0.25, 0.5, WHITE, 1.5);
  }
}
function stripe(L, s0, s1, off, w, col, step = 3) {
  const { e, G, heightAt, net } = L;
  if (s1 - s0 < 0.2) return;
  const S = net.strip(e, s0, s1, step);
  let pa = -1, pb = -1;
  for (const p of S) {
    const ax = p.x + p.rx * (off - w / 2), az = p.z + p.rz * (off - w / 2);
    const bx = p.x + p.rx * (off + w / 2), bz = p.z + p.rz * (off + w / 2);
    const ha = net.edgeHeight(e, p.s, ax, az, heightAt) + 0.062, hb = net.edgeHeight(e, p.s, bx, bz, heightAt) + 0.062;
    const a = G.v(ax, ha, az, 0, 1, 0, 0, 0, col), b = G.v(bx, hb, bz, 0, 1, 0, 0, 0, col);
    if (pa >= 0) G.quadUp(pa, pb, b, a);
    pa = a;
    pb = b;
  }
}
function dashes(L, s0, s1, off, w, col, dash, gap) {
  const period = dash + gap;
  let s = s0 + ((L.e.seed % 100) / 100) * gap * 0.5;
  for (; s < s1; s += period) stripe(L, s, Math.min(s + dash, s1), off, w, col, dash);
}
function bar(L, s, o0, o1, depth) {
  const { e, G, heightAt, net } = L;
  const f = net.frameAt(e, s);
  const rx = -f.tz, rz = f.tx;
  const pts = [
    [f.x + rx * o0 - f.tx * depth / 2, f.z + rz * o0 - f.tz * depth / 2],
    [f.x + rx * o1 - f.tx * depth / 2, f.z + rz * o1 - f.tz * depth / 2],
    [f.x + rx * o1 + f.tx * depth / 2, f.z + rz * o1 + f.tz * depth / 2],
    [f.x + rx * o0 + f.tx * depth / 2, f.z + rz * o0 + f.tz * depth / 2],
  ];
  const id = pts.map((p) => G.v(p[0], net.edgeHeight(e, s, p[0], p[1], heightAt) + 0.062, p[1], 0, 1, 0, 0, 0, WHITE));
  G.quadUp(id[0], id[1], id[2], id[3]);
}
