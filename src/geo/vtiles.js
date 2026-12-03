// Fast fallback map source: OpenFreeMap vector tiles (OpenMapTiles schema, built from OpenStreetMap).
// Decodes Mapbox Vector Tiles and converts them into the same way/node structure as Overpass data.
import { cleanRing } from '../util.js';

const TILEJSON = 'https://tiles.openfreemap.org/planet';
const Z = 14;
let template = null;
const tileCache = new Map();

// ---------- minimal protobuf reader ----------
class PBF {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
    this.len = buf.length;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  varint() {
    let v = 0, shift = 0, b;
    do {
      b = this.buf[this.pos++];
      v += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b >= 0x80);
    return v;
  }
  svarint() {
    const v = this.varint();
    return v % 2 === 1 ? (v + 1) / -2 : v / 2;
  }
  string() {
    const n = this.varint();
    const s = new TextDecoder().decode(this.buf.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
  bytes() {
    const n = this.varint();
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos += this.varint();
    else if (wire === 5) this.pos += 4;
  }
}
function readValue(b) {
  const p = new PBF(b);
  let v = null;
  while (p.pos < p.len) {
    const tag = p.varint(), f = tag >> 3, w = tag & 7;
    if (f === 1) v = p.string();
    else if (f === 2) { v = p.view.getFloat32(p.pos, true); p.pos += 4; }
    else if (f === 3) { v = p.view.getFloat64(p.pos, true); p.pos += 8; }
    else if (f === 4 || f === 5) v = p.varint();
    else if (f === 6) v = p.svarint();
    else if (f === 7) v = !!p.varint();
    else p.skip(w);
  }
  return v;
}
function packed(p) {
  const end = p.varint() + p.pos;
  const out = [];
  while (p.pos < end) out.push(p.varint());
  return out;
}
export function decodeMVT(buf, wanted) {
  const p = new PBF(buf);
  const layers = {};
  while (p.pos < p.len) {
    const tag = p.varint();
    if (tag >> 3 !== 3) { p.skip(tag & 7); continue; }
    const lb = p.bytes();
    const L = new PBF(lb);
    let name = '', extent = 4096;
    const keys = [], values = [], feats = [];
    while (L.pos < L.len) {
      const t = L.varint(), f = t >> 3, w = t & 7;
      if (f === 1) name = L.string();
      else if (f === 2) feats.push(L.bytes());
      else if (f === 3) keys.push(L.string());
      else if (f === 4) values.push(readValue(L.bytes()));
      else if (f === 5) extent = L.varint();
      else L.skip(w);
    }
    if (wanted && !wanted.has(name)) continue;
    const out = [];
    for (const fb of feats) {
      const F = new PBF(fb);
      let id = 0, type = 0, tags = [], geom = [];
      while (F.pos < F.len) {
        const t = F.varint(), f = t >> 3, w = t & 7;
        if (f === 1) id = F.varint();
        else if (f === 2) tags = packed(F);
        else if (f === 3) type = F.varint();
        else if (f === 4) geom = packed(F);
        else F.skip(w);
      }
      const props = {};
      for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      out.push({ id, type, props, rings: decodeGeom(geom) });
    }
    layers[name] = { extent, features: out };
  }
  return layers;
}
function decodeGeom(g) {
  const rings = [];
  let x = 0, y = 0, cur = null, i = 0;
  while (i < g.length) {
    const ci = g[i++], cmd = ci & 7, n = ci >> 3;
    if (cmd === 1 || cmd === 2) {
      for (let k = 0; k < n; k++) {
        const dx = g[i++], dy = g[i++];
        x += (dx >> 1) ^ -(dx & 1);
        y += (dy >> 1) ^ -(dy & 1);
        if (cmd === 1) { cur = [[x, y]]; rings.push(cur); }
        else cur.push([x, y]);
      }
    } else if (cmd === 7 && cur) cur.push([cur[0][0], cur[0][1]]);
  }
  return rings;
}

// ---------- clipping in tile space ----------
function clipLine(pts, E) {
  const out = [];
  let cur = null;
  const inside = (p) => p[0] >= 0 && p[0] <= E && p[1] >= 0 && p[1] <= E;
  for (let i = 0; i < pts.length - 1; i++) {
    let [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    // Liang–Barsky
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    let ok = true;
    for (const [pp, q] of [[-dx, x0], [dx, E - x0], [-dy, y0], [dy, E - y0]]) {
      if (pp === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / pp;
      if (pp < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { cur = null; continue; }
    const a = [x0 + dx * t0, y0 + dy * t0], b = [x0 + dx * t1, y0 + dy * t1];
    if (!cur) { cur = [a]; out.push(cur); }
    cur.push(b);
    if (t1 < 1) cur = null;
    void inside;
  }
  return out.filter((l) => l.length >= 2);
}
function clipPoly(ring, E) {
  let pts = ring;
  const edges = [
    (p) => p[0] >= 0, (p) => p[0] <= E, (p) => p[1] >= 0, (p) => p[1] <= E,
  ];
  const isect = [
    (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])],
    (a, b) => [E, a[1] + ((b[1] - a[1]) * (E - a[0])) / (b[0] - a[0])],
    (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0],
    (a, b) => [a[0] + ((b[0] - a[0]) * (E - a[1])) / (b[1] - a[1]), E],
  ];
  for (let k = 0; k < 4 && pts.length; k++) {
    const inp = pts, res = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      const ci = edges[k](cur), pi = edges[k](prev);
      if (ci) { if (!pi) res.push(isect[k](prev, cur)); res.push(cur); }
      else if (pi) res.push(isect[k](prev, cur));
    }
    pts = res;
  }
  return pts;
}
const area2 = (r) => { let a = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a; };

// ---------- conversion ----------
const ROAD_CLASS = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', minor: 'residential', service: 'service', track: 'track', busway: 'busway', raceway: null };
function nodeId(x, z) {
  const xi = Math.round(x * 2) + 2097152, zi = Math.round(z * 2) + 2097152;
  return -(xi * 4194304 + zi) - 1;
}
let synth = 1;

async function getTemplate(signal) {
  if (template) return template;
  const r = await fetch(TILEJSON, { signal });
  if (!r.ok) throw new Error('tile index ' + r.status);
  const j = await r.json();
  template = j.tiles[0];
  return template;
}
function tileRange(b) {
  const n = 2 ** Z;
  const tx = (lon) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  };
  return { x0: tx(b.w), x1: tx(b.e), y0: ty(b.n), y1: ty(b.s) };
}
async function getTile(x, y, signal) {
  const k = x + '/' + y;
  if (tileCache.has(k)) return tileCache.get(k);
  const tpl = await getTemplate(signal);
  const url = tpl.replace('{z}', Z).replace('{x}', x).replace('{y}', y);
  let lastE;
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { signal });
      if (r.status === 204 || r.status === 404) { tileCache.set(k, {}); return {}; }
      if (!r.ok) throw new Error('tile ' + r.status);
      const buf = new Uint8Array(await r.arrayBuffer());
      const L = decodeMVT(buf, new Set(['transportation', 'transportation_name', 'building', 'landuse', 'landcover', 'park', 'water', 'waterway', 'poi']));
      tileCache.set(k, L);
      return L;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastE = e;
    }
  }
  throw lastE;
}

// Returns {ways, nodes, rels, tiles: [keys]} in the same shape parseOSM produces.
export async function fetchVectorArea(bbox, proj, seen, signal, onStatus, opts = {}) {
  const oceanOnly = !!opts.oceanOnly;
  const { x0, x1, y0, y1 } = tileRange(bbox);
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  let done = 0;
  const tiles = await Promise.all(jobs.map(([x, y]) => getTile(x, y, signal).then((t) => { onStatus?.({ done: ++done, total: jobs.length }); return [x, y, t]; })));
  const ways = [], rels = [], nodes = [];
  const n = 2 ** Z;
  for (const [tx, ty, L] of tiles) {
    const key = tx + '/' + ty;
    if (seen.has(key)) continue; // already converted earlier
    seen.add(key);
    const toLocal = (E) => (p) => {
      const lon = ((tx + p[0] / E) / n) * 360 - 180;
      const yy = (ty + p[1] / E) / n;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * yy))) * 180) / Math.PI;
      return proj.toLocal(lat, lon);
    };
    // names
    const names = [];
    if (L.transportation_name && !oceanOnly) {
      const E = L.transportation_name.extent, tl = toLocal(E);
      for (const f of L.transportation_name.features) {
        if (!f.props.name && !f.props.ref) continue;
        for (const r of f.rings) names.push({ name: f.props.name || '', ref: f.props.ref || '', pts: r.map(tl) });
      }
    }
    const nameAt = (x, z) => {
      let best = null, bd = 4;
      for (const nm of names) {
        for (let i = 0; i < nm.pts.length - 1; i++) {
          const a = nm.pts[i], b = nm.pts[i + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const L2 = dx * dx + dz * dz || 1;
          let t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
          if (d < bd) { bd = d; best = nm; }
        }
      }
      return best;
    };
    // roads and paths
    if (L.transportation && !oceanOnly) {
      const E = L.transportation.extent, tl = toLocal(E);
      for (const f of L.transportation.features) {
        const P = f.props;
        let hw = ROAD_CLASS[P.class];
        const tags = {};
        if (P.class === 'path') hw = P.subclass === 'pedestrian' ? 'pedestrian' : P.subclass === 'cycleway' ? 'cycleway' : P.subclass === 'steps' ? 'steps' : P.subclass === 'path' ? 'path' : 'footway';
        if (!hw) continue;
        if (P.ramp && /^(motorway|trunk|primary|secondary|tertiary)$/.test(hw)) hw += '_link';
        if (f.type !== 2) continue;
        tags.highway = hw;
        if (P.oneway === 1) tags.oneway = 'yes';
        else if (P.oneway === -1) tags.oneway = '-1';
        if (P.brunnel === 'bridge') tags.bridge = 'yes';
        if (P.brunnel === 'tunnel') tags.tunnel = 'yes';
        if (P.layer) tags.layer = String(P.layer);
        if (P.service) tags.service = P.service;
        if (P.surface === 'unpaved') tags.surface = 'unpaved';
        if (P.access === 'no' || P.access === 'private') tags.access = 'private';
        for (const part of f.rings.flatMap((r) => clipLine(r, E))) {
          const pts = part.map(tl);
          if (pts.length < 2) continue;
          const t = { ...tags };
          const mid = pts[Math.floor(pts.length / 2)];
          const nm = nameAt(mid[0], mid[1]);
          if (nm) { if (nm.name) t.name = nm.name; if (nm.ref) t.ref = nm.ref; }
          ways.push({ id: -(synth++), tags: t, nodes: pts.map((p) => nodeId(p[0], p[1])), pts, src: 'tiles' });
        }
      }
    }
    // polygons
    const polys = (layer, mkTags) => {
      if (!L[layer]) return;
      if (oceanOnly && layer !== 'water') return;
      const E = L[layer].extent, tl = toLocal(E);
      for (const f of L[layer].features) {
        if (f.type !== 3) continue;
        const tags = mkTags(f.props);
        if (!tags) continue;
        // group rings: positive area = outer
        const groups = [];
        for (const r of f.rings) {
          const c = clipPoly(r.slice(0, -1), E);
          if (c.length < 3) continue;
          const a = area2(c);
          if (a > 0 || !groups.length) groups.push({ outer: c, inner: [] });
          else groups[groups.length - 1].inner.push(c);
        }
        for (const g of groups) {
          const outer = cleanRing(g.outer.map(tl));
          if (outer.length < 3) continue;
          const inners = g.inner.map((r) => cleanRing(r.map(tl))).filter((r) => r.length >= 3);
          if (inners.length) rels.push({ id: -(synth++), tags, outers: [outer], inners });
          else ways.push({ id: -(synth++), tags, nodes: [], pts: [...outer, outer[0]], src: 'tiles' });
        }
      }
    };
    polys('building', (p) => {
      if (p.hide_3d) return null;
      const t = { building: 'yes', 'nd:tiles': '1' };
      if (p.render_height) t.height = String(p.render_height);
      if (p.render_min_height) t.min_height = String(p.render_min_height);
      if (p.colour && !/^#?(d6c|e0d|f2e)/i.test(p.colour)) t['building:colour'] = p.colour;
      return t;
    });
    polys('landuse', (p) => (p.class === 'residential' || p.class === 'commercial' || p.class === 'industrial' || p.class === 'retail' || p.class === 'cemetery' || p.class === 'railway' ? { landuse: p.class } : p.class === 'school' || p.class === 'hospital' ? { amenity: p.class } : null));
    polys('landcover', (p) => (p.class === 'wood' ? { natural: 'wood' } : p.class === 'grass' ? { landuse: 'grass' } : p.class === 'sand' ? { natural: 'sand' } : p.class === 'farmland' ? { landuse: 'farmland' } : null));
    polys('park', () => ({ leisure: 'park' }));
    polys('water', (p) => (p.class === 'ocean' ? { natural: 'water', sea: 'yes' } : oceanOnly || p.class === 'swimming_pool' ? null : { natural: 'water' }));
    // named businesses (for shop signs)
    if (L.poi && !oceanOnly) {
      const E = L.poi.extent, tl = toLocal(E);
      for (const f of L.poi.features) {
        if (f.type !== 1 || !f.props.name || !f.rings.length) continue;
        const q = f.rings[0][0];
        if (q[0] < 0 || q[1] < 0 || q[0] > E || q[1] > E) continue;
        const [x, z] = tl(q);
        nodes.push({ id: -(synth++), tags: { name: String(f.props.name), 'nd:poi': String(f.props.class || 'shop'), 'nd:poisub': String(f.props.subclass || '') }, x, z, src: 'tiles' });
      }
    }
    if (L.waterway && !oceanOnly) {
      const E = L.waterway.extent, tl = toLocal(E);
      for (const f of L.waterway.features) {
        if (f.type !== 2 || f.props.brunnel === 'tunnel') continue;
        for (const part of f.rings.flatMap((r) => clipLine(r, E))) ways.push({ id: -(synth++), tags: { waterway: f.props.class || 'stream' }, nodes: [], pts: part.map(tl), src: 'tiles' });
      }
    }
  }
  return { ways, nodes, rels };
}
