// Small shared helpers: math, hashing, 2D geometry, spatial hash.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const TAU = Math.PI * 2;
export function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export function hash32(n) {
  n = n | 0;
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n = n ^ (n >>> 4);
  n = Math.imul(n, 0x27d4eb2d);
  n = n ^ (n >>> 15);
  return n >>> 0;
}
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export const rand01 = (seed) => hash32(seed) / 4294967296;
export function mulberry32(a) {
  a = a >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Mix an OSM id (can exceed 2^32) into a 32-bit seed.
export function idSeed(id, salt = 0) {
  const lo = id % 4294967296;
  const hi = Math.floor(id / 4294967296);
  return hash32((lo ^ hash32(hi + salt * 7919)) + salt);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// Cooperative yielding so long builds keep the loading animation alive.
export class Budget {
  constructor(ms = 12) {
    this.ms = ms;
    this.t = performance.now();
  }
  async tick() {
    if (performance.now() - this.t > this.ms) {
      await new Promise((r) => setTimeout(r, 0));
      this.t = performance.now();
    }
  }
}

// ---------- 2D geometry (points are [x, z]) ----------
export function polyArea(p) {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i], r = p[(i + 1) % n];
    a += q[0] * r[1] - r[0] * q[1];
  }
  return a / 2;
}
export function polyCentroid(p) {
  let x = 0, z = 0, a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[i], r = p[(i + 1) % n];
    const c = q[0] * r[1] - r[0] * q[1];
    a += c;
    x += (q[0] + r[0]) * c;
    z += (q[1] + r[1]) * c;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0;
    for (const q of p) { sx += q[0]; sz += q[1]; }
    return [sx / p.length, sz / p.length];
  }
  return [x / (3 * a), z / (3 * a)];
}
export function polyBounds(p) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const q of p) {
    if (q[0] < a) a = q[0];
    if (q[1] < b) b = q[1];
    if (q[0] > c) c = q[0];
    if (q[1] > d) d = q[1];
  }
  return [a, b, c, d];
}
export function pointInPoly(x, z, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], zi = p[i][1], xj = p[j][0], zj = p[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// Distance from point to segment; returns {d, t}
export function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const L2 = dx * dx + dz * dz;
  let t = L2 > 1e-12 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
  t = clamp(t, 0, 1);
  const cx = ax + dx * t, cz = az + dz * t;
  const ex = px - cx, ez = pz - cz;
  return { d: Math.sqrt(ex * ex + ez * ez), t, cx, cz };
}
// Remove closing duplicate + consecutive duplicates.
export function cleanRing(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 0.01 || Math.abs(q[1] - p[1]) > 0.01) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01) out.pop();
  }
  return out;
}
// Minimum-area oriented rectangle (rotating edges).
export function minAreaRect(p) {
  let best = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    let ux = b[0] - a[0], uz = b[1] - a[1];
    const L = Math.hypot(ux, uz);
    if (L < 1e-6) continue;
    ux /= L; uz /= L;
    let mnU = Infinity, mxU = -Infinity, mnV = Infinity, mxV = -Infinity;
    for (const q of p) {
      const u = q[0] * ux + q[1] * uz, v = -q[0] * uz + q[1] * ux;
      if (u < mnU) mnU = u;
      if (u > mxU) mxU = u;
      if (v < mnV) mnV = v;
      if (v > mxV) mxV = v;
    }
    const area = (mxU - mnU) * (mxV - mnV);
    if (!best || area < best.area) {
      const cu = (mnU + mxU) / 2, cv = (mnV + mxV) / 2;
      best = { area, ux, uz, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, hu: (mxU - mnU) / 2, hv: (mxV - mnV) / 2 };
    }
  }
  if (!best) return null;
  // normalise so u is the long axis
  if (best.hv > best.hu) {
    const { ux, uz } = best;
    best = { ...best, ux: -uz, uz: ux, hu: best.hv, hv: best.hu };
  }
  return best;
}
// Inset a simple polygon (CCW or CW) by distance d using mitred offset lines.
export function insetPolygon(p, d) {
  const n = p.length;
  const sign = polyArea(p) > 0 ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n];
    let e1x = b[0] - a[0], e1z = b[1] - a[1];
    let e2x = c[0] - b[0], e2z = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
    e1x /= l1; e1z /= l1; e2x /= l2; e2z /= l2;
    // inward normals
    const n1x = -e1z * sign, n1z = e1x * sign, n2x = -e2z * sign, n2z = e2x * sign;
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) { mx = n1x; mz = n1z; } else { mx /= ml; mz /= ml; }
    const cosH = mx * n1x + mz * n1z;
    const k = d / Math.max(cosH, 0.3);
    out.push([b[0] + mx * k, b[1] + mz * k]);
  }
  return out;
}
export function segmentsIntersect(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
export function polySelfIntersects(p) {
  const n = p.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n])) return true;
    }
  return false;
}

// ---------- spatial hash ----------
export class SpatialHash {
  constructor(cell = 16) {
    this.cell = cell;
    this.map = new Map();
    this.stamp = 1;
  }
  key(ix, iz) {
    return (ix + 32768) * 65536 + (iz + 32768);
  }
  insert(item, minx, minz, maxx, maxz) {
    const c = this.cell;
    const x0 = Math.floor(minx / c), x1 = Math.floor(maxx / c), z0 = Math.floor(minz / c), z1 = Math.floor(maxz / c);
    item._cells = [];
    for (let ix = x0; ix <= x1; ix++)
      for (let iz = z0; iz <= z1; iz++) {
        const k = this.key(ix, iz);
        let a = this.map.get(k);
        if (!a) this.map.set(k, (a = []));
        a.push(item);
        item._cells.push(k);
      }
  }
  remove(item) {
    if (!item._cells) return;
    for (const k of item._cells) {
      const a = this.map.get(k);
      if (!a) continue;
      const i = a.indexOf(item);
      if (i >= 0) a.splice(i, 1);
    }
    item._cells = null;
  }
  query(minx, minz, maxx, maxz, cb) {
    const c = this.cell;
    const s = ++this.stamp;
    const x0 = Math.floor(minx / c), x1 = Math.floor(maxx / c), z0 = Math.floor(minz / c), z1 = Math.floor(maxz / c);
    for (let ix = x0; ix <= x1; ix++)
      for (let iz = z0; iz <= z1; iz++) {
        const a = this.map.get(this.key(ix, iz));
        if (!a) continue;
        for (let i = 0; i < a.length; i++) {
          const it = a[i];
          if (it._q === s) continue;
          it._q = s;
          if (cb(it) === false) return;
        }
      }
  }
}

// ---------- tileable value noise for canvas textures ----------
export function makeNoise2(seed, period) {
  const P = period;
  const g = new Float32Array(P * P);
  const r = mulberry32(seed);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % P) + P) % P, y0 = ((yi % P) + P) % P, x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
    const a = g[y0 * P + x0], b = g[y0 * P + x1], c = g[y1 * P + x0], d = g[y1 * P + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}
export function fbm(noise, x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += noise(x * f, y * f) * a;
    n += a;
    a *= 0.5;
    f *= 2;
  }
  return s / n;
}

export function fmtDist(m, imperial) {
  if (imperial) {
    const mi = m / 1609.34;
    return mi < 0.2 ? `${Math.round(m * 3.281 / 10) * 10} ft` : `${mi.toFixed(1)} mi`;
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}
