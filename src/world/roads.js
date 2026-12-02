// Road network built from OpenStreetMap highway ways: graph, junction
// geometry (kerb fillets), lanes, traffic controls and a surface lookup.
import { clamp, segDist, SpatialHash, pointInPoly, polyBounds, idSeed, rand01 } from '../util.js';

export const CLASS = {
  motorway: { lw: 3.65, l1: 2, l2: 4, extra: 3, speed: 100, rank: 10, sidewalk: 0 },
  trunk: { lw: 3.5, l1: 2, l2: 4, extra: 1.5, speed: 80, rank: 9, sidewalk: 0 },
  primary: { lw: 3.4, l1: 2, l2: 2, extra: 1.4, speed: 60, rank: 8, sidewalk: 1 },
  secondary: { lw: 3.3, l1: 1, l2: 2, extra: 1.2, speed: 50, rank: 7, sidewalk: 1 },
  tertiary: { lw: 3.2, l1: 1, l2: 2, extra: 1.0, speed: 50, rank: 6, sidewalk: 1 },
  link: { lw: 3.8, l1: 1, l2: 2, extra: 0.8, speed: 50, rank: 5, sidewalk: 0 },
  unclassified: { lw: 3.0, l1: 1, l2: 2, extra: 0, speed: 50, rank: 4, sidewalk: 0 },
  residential: { lw: 3.0, l1: 1, l2: 2, extra: 1.2, speed: 40, rank: 3, sidewalk: 1 },
  road: { lw: 3.0, l1: 1, l2: 2, extra: 0, speed: 40, rank: 3, sidewalk: 0 },
  living_street: { lw: 2.8, l1: 1, l2: 2, extra: 0, speed: 15, rank: 2, sidewalk: 0 },
  busway: { lw: 3.5, l1: 1, l2: 2, extra: 0, speed: 40, rank: 1, sidewalk: 0 },
  service: { lw: 4.2, l1: 1, l2: 1, extra: 0, speed: 20, rank: 1, sidewalk: 0 },
  track: { lw: 3.0, l1: 1, l2: 1, extra: 0, speed: 20, rank: 0, sidewalk: 0 },
};
const DRIVABLE = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'road',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'busway', 'track',
]);
export const SPLAT_SERVICE = new Set(['driveway', 'parking_aisle', 'drive-through', 'emergency_access']);

export function isRoadWay(t) {
  if (!t.highway || !DRIVABLE.has(t.highway)) return false;
  if (t.area === 'yes') return false;
  if (t.highway === 'service' && SPLAT_SERVICE.has(t.service)) return false;
  if (t.highway === 'track') return false; // tracks are painted as dirt on the ground
  return true;
}

function parseWidth(v) {
  if (!v) return 0;
  const m = /([\d.]+)\s*(m|ft|')?/.exec(v);
  if (!m) return 0;
  let w = parseFloat(m[1]);
  if (m[2] === 'ft' || m[2] === "'") w *= 0.3048;
  return w > 2 && w < 40 ? w : 0;
}
export function parseSpeed(v) {
  if (!v) return 0;
  const m = /(\d+)\s*(mph)?/.exec(v);
  if (!m) return 0;
  const n = parseInt(m[1]);
  return m[2] ? n * 1.609 : n;
}
function yesNo(v) {
  if (v === undefined) return null;
  if (v === 'no' || v === 'none' || v === 'separate') return false;
  return true;
}
function sideTags(t, key) {
  let l = null, r = null;
  const b = t[key];
  if (b === 'both' || b === 'yes') l = r = true;
  else if (b === 'left') { l = true; r = false; }
  else if (b === 'right') { l = false; r = true; }
  else if (b === 'no' || b === 'none' || b === 'separate') l = r = false;
  const both = yesNo(t[key + ':both']);
  if (both !== null) l = r = both;
  const L = yesNo(t[key + ':left']), Rr = yesNo(t[key + ':right']);
  if (L !== null) l = L;
  if (Rr !== null) r = Rr;
  return { l, r };
}
function parkTags(t) {
  const v = (x) => (x === undefined ? null : /^(parallel|diagonal|perpendicular|lane|street_side|yes|half_on_kerb|on_kerb|marked)$/.test(x));
  let l = null, r = null;
  for (const pre of ['parking:lane', 'parking']) {
    const b = v(t[pre + ':both']);
    if (b !== null) l = r = b;
    const L = v(t[pre + ':left']), Rr = v(t[pre + ':right']);
    if (L !== null) l = L;
    if (Rr !== null) r = Rr;
  }
  return { l, r };
}

const perp = (u) => [-u[1], u[0]]; // right-hand side in our x=east, z=south plane

export class RoadNetwork {
  constructor(rules) {
    this.rules = rules;
    this.ways = new Map();
    this.ctrl = new Map(); // tagged control nodes
    this.nodes = new Map();
    this.edges = [];
    this.hash = new SpatialHash(16);
    this.nodeHash = new SpatialHash(40);
    this.version = 0;
  }
  addData(ways, nodes) {
    let added = 0;
    for (const w of ways) {
      if (!isRoadWay(w.tags) || this.ways.has(w.id)) continue;
      if (w.tags.tunnel && w.tags.tunnel !== 'no') continue; // can't be seen; skip
      if (w.nodes.length !== w.pts.length || w.pts.length < 2) continue;
      this.ways.set(w.id, w);
      added++;
    }
    for (const n of nodes) if (n.tags.highway) this.ctrl.set(n.id, n);
    return added;
  }

  spec(w, urbanAt) {
    const t = w.tags, rules = this.rules;
    const hwT = t.highway;
    const kind = CLASS[hwT] ? hwT : hwT.endsWith('_link') ? 'link' : 'road';
    const cls = CLASS[kind];
    let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' ? 1 : t.oneway === '-1' ? -1 : 0;
    if (!oneway && (t.junction === 'roundabout' || t.junction === 'circular' || hwT === 'motorway') && t.oneway !== 'no') oneway = 1;
    const lanes = parseInt(t.lanes) > 0 && parseInt(t.lanes) < 12 ? parseInt(t.lanes) : 0;
    let lanesF, lanesB;
    if (oneway) {
      lanesF = lanes || cls.l1;
      lanesB = 0;
    } else {
      const lf = parseInt(t['lanes:forward']), lb = parseInt(t['lanes:backward']);
      lanesF = lf > 0 ? lf : lanes ? Math.max(1, Math.floor(lanes / 2)) : Math.max(1, Math.ceil(cls.l2 / 2));
      lanesB = lb > 0 ? lb : lanes ? Math.max(1, lanes - lanesF) : lanesF;
    }
    let extra = cls.extra;
    if (kind === 'residential' && rules.wideSuburbs) extra = 4.0;
    let width = parseWidth(t.width) || parseWidth(t['width:carriageway']);
    const measured = !!width;
    if (!width) {
      if (!oneway && cls.l2 === 1) width = cls.lw;
      else width = (lanesF + lanesB) * cls.lw + (oneway ? extra * 0.5 : extra);
    }
    if (t.highway === 'service' && t.service === 'alley') width = Math.min(width, 3.8);
    const speed = parseSpeed(t.maxspeed) || cls.speed;
    const layer = parseInt(t.layer) || 0;
    return {
      kind, cls, oneway, lanesF, lanesB, width, measured,
      hw: width / 2,
      speed: speed / 3.6, speedTagged: !!parseSpeed(t.maxspeed), speedLabel: t.maxspeed || '',
      rank: cls.rank,
      name: t.name || t.ref || '',
      bridge: !!t.bridge && t.bridge !== 'no',
      layer,
      sideTag: sideTags(t, 'sidewalk'),
      parkTag: parkTags(t),
      dirt: t.surface && /^(unpaved|dirt|gravel|ground|grass|sand|compacted|fine_gravel|earth|mud)$/.test(t.surface),
      roundabout: t.junction === 'roundabout' || t.junction === 'circular',
      private: t.access === 'private' || t.access === 'no',
    };
  }

  // Rebuild the whole graph from all ways seen so far.
  rebuild(heightAt, urbanAt) {
    const rules = this.rules;
    const use = new Map();
    for (const w of this.ways.values()) {
      const n = w.nodes.length;
      for (let i = 0; i < n; i++) {
        const id = w.nodes[i];
        use.set(id, (use.get(id) || 0) + (i === 0 || i === n - 1 ? 2 : 1));
      }
    }
    const nodes = new Map();
    const edges = [];
    const nidIndex = new Map();
    const getNode = (id, p) => {
      let N = nodes.get(id);
      if (!N) {
        N = { id, x: p[0], z: p[1], ends: [], h: 0 };
        nodes.set(id, N);
      }
      return N;
    };
    for (const w of this.ways.values()) {
      const sp = this.spec(w, urbanAt);
      let ids = w.nodes, pts = w.pts;
      if (sp.oneway === -1) {
        ids = ids.slice().reverse();
        pts = pts.slice().reverse();
        sp.oneway = 1;
      }
      let start = 0;
      for (let i = 1; i < ids.length; i++) {
        if (i === ids.length - 1 || use.get(ids[i]) >= 2) {
          const ep = pts.slice(start, i + 1), en = ids.slice(start, i + 1);
          const e = this.makeEdge(w, sp, ep, en, start, urbanAt);
          if (e) {
            e.a = getNode(en[0], ep[0]);
            e.b = getNode(en[en.length - 1], ep[ep.length - 1]);
            e.a.ends.push({ e, atStart: true });
            e.b.ends.push({ e, atStart: false });
            edges.push(e);
            for (let k = 0; k < en.length; k++) {
              let arr = nidIndex.get(en[k]);
              if (!arr) nidIndex.set(en[k], (arr = []));
              arr.push({ e, s: e.cum[k] });
            }
          }
          start = i;
        }
      }
    }
    this.nodes = nodes;
    this.edges = edges;
    this.nidIndex = nidIndex;
    for (const N of nodes.values()) N.h = heightAt(N.x, N.z);
    // node hash
    this.nodeHash = new SpatialHash(40);
    for (const N of nodes.values()) this.nodeHash.insert(N, N.x, N.z, N.x, N.z);
    this.applyControls();
    for (const N of nodes.values()) this.junction(N);
    for (const e of edges) this.finishEdge(e);
    this.buildHash(heightAt);
    this.version++;
  }

  makeEdge(w, sp, pts, nids, startIdx, urbanAt) {
    const cum = new Float32Array(pts.length);
    for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const len = cum[cum.length - 1];
    if (len < 0.3) return null;
    const mid = this.pointAt({ pts, cum }, len / 2);
    const urban = urbanAt(mid[0], mid[1]);
    const rules = this.rules;
    const e = Object.assign({}, sp);
    e.id = w.id + ':' + startIdx;
    e.way = w;
    e.seed = idSeed(w.id, startIdx);
    e.pts = pts;
    e.nids = nids;
    e.cum = cum;
    e.len = len;
    e.urban = urban;
    const defSw = sp.cls.sidewalk && urban && !sp.roundabout;
    e.sw = { l: sp.sideTag.l ?? !!defSw, r: sp.sideTag.r ?? !!defSw };
    e.swGenerated = { l: sp.sideTag.l === null, r: sp.sideTag.r === null };
    e.swW = rules.wideSuburbs ? 1.5 : 1.8;
    e.verge = rules.wideSuburbs && (sp.kind === 'residential' || sp.kind === 'tertiary') ? 1.4 : sp.kind === 'residential' ? 0.3 : 0.5;
    const canPark = sp.kind === 'residential' || sp.kind === 'unclassified' || sp.kind === 'tertiary';
    const defPark = canPark && urban && e.hw >= 4.4 && !sp.oneway;
    e.park = { l: sp.parkTag.l ?? defPark, r: sp.parkTag.r ?? defPark };
    if (e.hw < 3.6) e.park = { l: false, r: false };
    e.curbs = urban || e.sw.l || e.sw.r;
    e.crossings = [];
    e.stopSigns = []; // {s, atB}
    e.markings = sp.kind !== 'service' && sp.kind !== 'living_street' && !sp.dirt;
    return e;
  }

  applyControls() {
    for (const N of this.nodes.values()) {
      N.deg = N.ends.length;
      N.signal = false;
      N.stop = false;
      N.giveWay = false;
      N.turning = false;
    }
    for (const c of this.ctrl.values()) {
      const hw = c.tags.highway;
      const N = this.nodes.get(c.id);
      if (hw === 'turning_circle' || hw === 'mini_roundabout') {
        if (N && N.ends.length === 1) N.turning = true;
        continue;
      }
      if (hw === 'traffic_signals') {
        let J = N && N.ends.length >= 3 ? N : null;
        if (!J) J = this.nearestJunction(c.x, c.z, 32);
        if (J) J.signal = true;
        continue;
      }
      if (hw === 'stop' || hw === 'give_way') {
        if (N && N.ends.length >= 3) {
          if (hw === 'stop') N.stop = true;
          else N.giveWay = true;
          continue;
        }
        const refs = this.nidIndex.get(c.id);
        if (!refs) continue;
        const r = refs[0];
        // approach toward whichever end junction is nearer
        const toB = r.e.len - r.s < r.s;
        r.e.stopSigns.push({ s: r.s, atB: toB, kind: hw, x: c.x, z: c.z, dir: c.tags.direction });
        continue;
      }
      if (hw === 'crossing') {
        const refs = this.nidIndex.get(c.id);
        if (!refs) continue;
        const type = c.tags.crossing || c.tags['crossing:markings'] || 'marked';
        if (/^(unmarked|no|informal)$/.test(type)) continue;
        for (const r of refs) if (r.s > 0.5 && r.s < r.e.len - 0.5) r.e.crossings.push({ s: r.s, signals: type === 'traffic_signals' });
      }
    }
  }
  nearestJunction(x, z, maxD) {
    let best = null, bd = maxD;
    this.nodeHash.query(x - maxD, z - maxD, x + maxD, z + maxD, (N) => {
      if (N.ends.length < 3) return;
      const d = Math.hypot(N.x - x, N.z - z);
      if (d < bd) { bd = d; best = N; }
    });
    return best;
  }

  pointAt(e, s) {
    const { pts, cum } = e;
    if (s <= 0) return pts[0];
    const n = pts.length;
    if (s >= cum[n - 1]) return pts[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const t = (s - cum[lo]) / (cum[hi] - cum[lo] || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
  }
  // position + tangent at distance s
  frameAt(e, s, out = {}) {
    const { pts, cum } = e;
    const n = pts.length;
    s = clamp(s, 0, cum[n - 1]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const L = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / L;
    const tx = (pts[hi][0] - pts[lo][0]) / L, tz = (pts[hi][1] - pts[lo][1]) / L;
    out.x = pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t;
    out.z = pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t;
    out.tx = tx;
    out.tz = tz;
    out.seg = lo;
    return out;
  }
  // direction pointing away from node along the edge
  branchDir(N, en) {
    const e = en.e;
    const d = Math.min(8, e.len * 0.5);
    const p = this.pointAt(e, en.atStart ? d : e.len - d);
    let ux = p[0] - N.x, uz = p[1] - N.z;
    const L = Math.hypot(ux, uz) || 1;
    return [ux / L, uz / L];
  }

  junction(N) {
    const ends = N.ends;
    const d = ends.length;
    for (const en of ends) {
      en.u = this.branchDir(N, en);
      en.ang = Math.atan2(en.u[1], en.u[0]);
      en.hw = en.e.hw;
      en.set = 0;
      en.curbP = 0;
      en.curbM = 0;
      en.miter = null;
      en.node = N;
      if (en.atStart) en.e.endA = en;
      else en.e.endB = en;
    }
    N.poly = null;
    N.corners = [];
    if (d === 2) {
      const [E1, E2] = ends;
      const p1 = perp(E1.u), p2 = perp(E2.u);
      let mx = -p1[0] + p2[0], mz = -p1[1] + p2[1];
      const ml = Math.hypot(mx, mz);
      if (ml > 1e-4) {
        mx /= ml; mz /= ml;
        const k2 = 1 / Math.max(0.35, mx * p2[0] + mz * p2[1]);
        const k1 = 1 / Math.max(0.35, -mx * p1[0] - mz * p1[1]);
        E2.miter = [mx * k2, mz * k2];
        E1.miter = [-mx * k1, -mz * k1];
      }
      return;
    }
    if (d < 3) return;
    ends.sort((a, b) => a.ang - b.ang);
    for (let i = 0; i < d; i++) {
      const A = ends[i], B = ends[(i + 1) % d];
      let phi = B.ang - A.ang;
      if (phi <= 1e-4) phi += Math.PI * 2;
      const pA = perp(A.u), pB = perp(B.u);
      const P = [N.x + pA[0] * A.hw, N.z + pA[1] * A.hw];
      const Q = [N.x - pB[0] * B.hw, N.z - pB[1] * B.hw];
      const c = { A, B, phi, arc: null, tA: 0, tB: 0, TA: P, TB: Q, r: 0, center: null };
      if (phi < Math.PI - 0.15) {
        const det = -A.u[0] * B.u[1] + B.u[0] * A.u[1];
        const rx = Q[0] - P[0], rz = Q[1] - P[1];
        let t = (-rx * B.u[1] + B.u[0] * rz) / det;
        let s = (A.u[0] * rz - A.u[1] * rx) / det;
        t = clamp(t, 0, 30);
        s = clamp(s, 0, 30);
        const major = Math.max(A.e.rank, B.e.rank) >= 6;
        let r = A.e.kind === 'service' || B.e.kind === 'service' ? 2.5 : major ? 6.5 : 4.5;
        const half = phi / 2;
        let dt = r / Math.tan(half);
        if (dt > 10) { dt = 10; r = dt * Math.tan(half); }
        c.tA = t + dt;
        c.tB = s + dt;
        c.TA = [P[0] + A.u[0] * c.tA, P[1] + A.u[1] * c.tA];
        c.TB = [Q[0] + B.u[0] * c.tB, Q[1] + B.u[1] * c.tB];
        const C1 = [c.TA[0] + pA[0] * r, c.TA[1] + pA[1] * r];
        const C2 = [c.TB[0] - pB[0] * r, c.TB[1] - pB[1] * r];
        if (Math.hypot(C1[0] - C2[0], C1[1] - C2[1]) < 0.6) {
          const C = [(C1[0] + C2[0]) / 2, (C1[1] + C2[1]) / 2];
          c.center = C;
          c.r = r;
          let a0 = Math.atan2(c.TA[1] - C[1], c.TA[0] - C[0]);
          let a1 = Math.atan2(c.TB[1] - C[1], c.TB[0] - C[0]);
          let da = a1 - a0;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          const k = Math.max(2, Math.ceil(Math.abs(da) / 0.18));
          c.arc = [];
          c.a0 = a0;
          c.da = da;
          for (let j = 1; j < k; j++) {
            const a = a0 + (da * j) / k;
            c.arc.push([C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]);
          }
        }
      } else {
        c.reflex = phi > Math.PI + 0.15;
      }
      A.curbP = c.tA;
      B.curbM = c.tB;
      N.corners.push(c);
    }
    for (const en of ends) en.set = Math.max(en.curbP, en.curbM, 0.5);
  }

  finishEdge(e) {
    const A = e.endA, B = e.endB;
    let sa = A.node.ends.length >= 3 ? A.set : 0;
    let sb = B.node.ends.length >= 3 ? B.set : 0;
    if (sa + sb > e.len * 0.96) {
      const k = (e.len * 0.96) / (sa + sb);
      sa *= k;
      sb *= k;
      A.set = sa;
      B.set = sb;
    }
    e.setA = sa;
    e.setB = sb;
    // kerb start distances per side (edge-relative)
    const deg = (x) => x.node.ends.length >= 3;
    e.curbA = { R: deg(A) ? A.curbP : 0, L: deg(A) ? A.curbM : 0 };
    e.curbB = { L: deg(B) ? B.curbP : 0, R: deg(B) ? B.curbM : 0 };
    e.mitA = A.miter ? A.miter : null; // right-hand offset vector at start
    e.mitB = B.miter ? [-B.miter[0], -B.miter[1]] : null;
    // edge-level control flags for traffic
    e.ctrlA = this.control(A);
    e.ctrlB = this.control(B);
    for (const ss of e.stopSigns) {
      const tgt = ss.atB ? e.ctrlB : e.ctrlA;
      if (!tgt.signal) tgt[ss.kind === 'stop' ? 'stop' : 'giveWay'] = true;
    }
  }
  // control for traffic arriving at node through this branch
  control(en) {
    const N = en.node;
    const c = { signal: false, group: 0, stop: false, giveWay: false, node: N };
    if (N.ends.length < 3) return c;
    if (N.signal) {
      if (!N.groups) this.makeGroups(N);
      c.signal = true;
      c.group = en.group;
      return c;
    }
    if (N.stop || N.giveWay) {
      const maxRank = Math.max(...N.ends.map((x) => x.e.rank));
      const allSame = N.ends.every((x) => x.e.rank === maxRank);
      if (allSame || en.e.rank < maxRank) {
        if (N.stop) c.stop = true;
        else c.giveWay = true;
      }
    } else {
      const maxRank = Math.max(...N.ends.map((x) => x.e.rank));
      if (en.e.rank < maxRank) c.giveWay = true;
    }
    return c;
  }
  makeGroups(N) {
    let g = 0;
    for (const en of N.ends) en.group = -1;
    for (const en of N.ends) {
      if (en.group >= 0) continue;
      en.group = g;
      for (const o of N.ends) {
        if (o.group >= 0) continue;
        let da = Math.abs(o.ang - en.ang);
        if (da > Math.PI) da = Math.PI * 2 - da;
        if (Math.abs(da - Math.PI) < 0.75) { o.group = g; break; }
      }
      g++;
    }
    N.groups = g;
    const rank = Math.max(...N.ends.map((x) => x.e.rank));
    N.green = rank >= 6 ? 22 : 16;
    N.cycle = g * (N.green + 3 + 2);
    N.phaseOff = rand01(Math.abs(N.id) % 2147483647) * N.cycle;
  }
  // 'G' | 'Y' | 'R'
  signalState(N, group, time) {
    if (!N.groups) return 'G';
    const slot = N.green + 5;
    const t = (time + N.phaseOff) % N.cycle;
    const cur = Math.floor(t / slot);
    if (cur !== group) return 'R';
    const k = t - cur * slot;
    return k < N.green ? 'G' : k < N.green + 3 ? 'Y' : 'R';
  }

  // ---------- strip sampling ----------
  // Returns samples between s0..s1 with right-hand normals (mitred at vertices).
  strip(e, s0, s1, maxStep = 4) {
    const out = [];
    if (s1 - s0 < 0.05) return out;
    const { pts, cum } = e;
    const n = pts.length;
    const segN = (i) => {
      const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
      const L = Math.hypot(dx, dz) || 1;
      return [-dz / L, dx / L];
    };
    const add = (s) => {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cum[m] <= s) lo = m;
        else hi = m;
      }
      let vi = -1;
      if (Math.abs(cum[lo] - s) < 1e-5) vi = lo;
      else if (Math.abs(cum[hi] - s) < 1e-5) vi = hi;
      let nr;
      if (vi === 0) nr = e.mitA || segN(0);
      else if (vi === n - 1) nr = e.mitB || segN(n - 2);
      else if (vi > 0) {
        const a = segN(vi - 1), b = segN(vi);
        let mx = a[0] + b[0], mz = a[1] + b[1];
        const ml = Math.hypot(mx, mz);
        if (ml < 1e-6) nr = b;
        else {
          mx /= ml; mz /= ml;
          const k = 1 / Math.max(0.5, mx * b[0] + mz * b[1]);
          nr = [mx * k, mz * k];
        }
      } else nr = segN(Math.min(lo, n - 2));
      const p = this.pointAt(e, s);
      out.push({ s, x: p[0], z: p[1], rx: nr[0], rz: nr[1] });
    };
    const bps = [s0];
    for (let i = 1; i < n - 1; i++) if (cum[i] > s0 + 1e-5 && cum[i] < s1 - 1e-5) bps.push(cum[i]);
    bps.push(s1);
    add(s0);
    for (let j = 0; j < bps.length - 1; j++) {
      const a = bps[j], b = bps[j + 1];
      const steps = Math.max(1, Math.ceil((b - a) / maxStep));
      for (let k = 1; k <= steps; k++) add(a + ((b - a) * k) / steps);
    }
    return out;
  }

  edgeHeight(e, s, x, z, heightAt) {
    if (e.bridge) return e.a.h + ((e.b.h - e.a.h) * clamp(s / e.len, 0, 1));
    return heightAt(x, z);
  }

  buildHash(heightAt) {
    const H = new SpatialHash(16);
    for (const e of this.edges) {
      const S = this.strip(e, 0, e.len, 6);
      const reach = e.hw + (e.sw.l || e.sw.r ? e.verge + e.swW : 0) + 0.4;
      for (let i = 0; i < S.length - 1; i++) {
        const a = S[i], b = S[i + 1];
        const it = {
          t: 0, e, ax: a.x, az: a.z, bx: b.x, bz: b.z, sA: a.s, sB: b.s,
          hA: this.edgeHeight(e, a.s, a.x, a.z, heightAt), hB: this.edgeHeight(e, b.s, b.x, b.z, heightAt), reach,
        };
        H.insert(it, Math.min(a.x, b.x) - reach, Math.min(a.z, b.z) - reach, Math.max(a.x, b.x) + reach, Math.max(a.z, b.z) + reach);
      }
    }
    for (const N of this.nodes.values()) {
      const poly = this.junctionPoly(N);
      if (!poly) continue;
      N.poly = poly;
      const [a, b, c, d] = polyBounds(poly);
      H.insert({ t: 1, N, poly, h: N.h }, a, b, c, d);
    }
    this.hash = H;
  }

  // Junction polygon built from the actual trimmed strip ends.
  junctionPoly(N) {
    if (N.ends.length < 3) return null;
    const poly = [];
    const d = N.ends.length;
    const tmp = {};
    for (let i = 0; i < d; i++) {
      const en = N.ends[i];
      const e = en.e;
      const s = en.atStart ? e.setA : e.len - e.setB;
      const f = this.frameAt(e, s, tmp);
      const rx = -f.tz, rz = f.tx;
      const R = [f.x + rx * e.hw, f.z + rz * e.hw], L = [f.x - rx * e.hw, f.z - rz * e.hw];
      // branch +perp side = edge right at start, edge left at end
      const plus = en.atStart ? R : L, minus = en.atStart ? L : R;
      poly.push(minus, plus);
      const c = N.corners[i];
      if (c) {
        if (c.tA < en.set - 0.05) poly.push(c.TA);
        if (c.arc) for (const p of c.arc) poly.push(p);
        const nx = N.ends[(i + 1) % d];
        if (c.tB < nx.set - 0.05) poly.push(c.TB);
      }
    }
    // drop near-duplicates
    const out = [];
    for (const p of poly) {
      const q = out[out.length - 1];
      if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) out.push(p);
    }
    if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.05) out.pop();
    return out.length >= 3 ? out : null;
  }

  // Surface under (x,z): returns kind 0 terrain, 1 road, 2 sidewalk/kerb, 3 verge.
  // Being on any carriageway (or junction plate) always wins; otherwise the closest
  // segment decides whether we're on its sidewalk, verge or just terrain.
  surfaceAt(x, z, yRef, heightAt, out = {}) {
    const ht = heightAt(x, z);
    const lim = yRef + 0.7;
    let road = -Infinity, roadE = null;
    let near = null, nearD = Infinity, nearR = null;
    this.hash.query(x, z, x, z, (it) => {
      if (it.t === 1) {
        if (ht + 0.05 <= lim && ht + 0.05 > road && pointInPoly(x, z, it.poly)) { road = ht + 0.05; roadE = null; }
        return;
      }
      const r = segDist(x, z, it.ax, it.az, it.bx, it.bz);
      if (r.d > it.reach) return;
      const e = it.e;
      if (r.d <= e.hw) {
        const h = (e.bridge ? it.hA + (it.hB - it.hA) * r.t : ht) + 0.05;
        if (h <= lim && h > road) { road = h; roadE = e; }
      } else if (r.d < nearD && !e.bridge) {
        nearD = r.d;
        near = it;
        nearR = r;
      }
    });
    if (road > -Infinity) {
      out.h = road;
      out.kind = 1;
      out.e = roadE;
      return out;
    }
    out.h = ht;
    out.kind = 0;
    out.e = null;
    if (near) {
      const it = near, e = it.e, r = nearR;
      const right = (it.bx - it.ax) * (z - it.az) - (it.bz - it.az) * (x - it.ax) > 0;
      const has = e.sw[right ? 'r' : 'l'];
      if (!has && !e.curbs) return out;
      const sAlong = it.sA + (it.sB - it.sA) * r.t;
      const c0 = right ? e.curbA.R : e.curbA.L, c1 = right ? e.curbB.R : e.curbB.L;
      if (sAlong < c0 || sAlong > e.len - c1) return out;
      const dd = r.d - e.hw;
      let h = null, k = 0;
      if (dd < 0.18) { h = ht + 0.17; k = 2; }
      else if (has && dd > e.verge && dd < e.verge + e.swW) { h = ht + 0.17; k = 2; }
      else if (has && dd <= e.verge) { h = ht + 0.12; k = 3; }
      if (h !== null && h <= lim) {
        out.h = h;
        out.kind = k;
        out.e = e;
      }
    }
    return out;
  }

  // nearest edge to point within maxD; filter(e) optional
  nearestEdge(x, z, maxD = 60, filter = null) {
    let best = null, bd = maxD;
    const tmp = { s: 0 };
    this.hash.query(x - maxD, z - maxD, x + maxD, z + maxD, (it) => {
      if (it.t !== 0) return;
      if (filter && !filter(it.e)) return;
      const r = segDist(x, z, it.ax, it.az, it.bx, it.bz);
      if (r.d < bd) {
        bd = r.d;
        best = { e: it.e, d: r.d, s: it.sA + (it.sB - it.sA) * r.t, x: r.cx, z: r.cz };
      }
    });
    return best;
  }

  // lateral offset (edge-right coordinates) of lane k for travel dir (+1 a->b, -1 b->a)
  laneOffset(e, dir, k = 0) {
    const side = this.rules.leftHand ? -1 : 1;
    if (e.oneway) {
      const pl = e.park.l ? 2.3 : 0, pr = e.park.r ? 2.3 : 0;
      const lw = (2 * e.hw - pl - pr) / e.lanesF;
      return -e.hw + pl + (k + 0.5) * lw;
    }
    const travelRight = dir > 0 ? side > 0 : side < 0; // lanes on edge-right side?
    const parkHere = travelRight ? e.park.r : e.park.l;
    const n = dir > 0 ? e.lanesF : e.lanesB;
    const avail = e.hw - (parkHere ? 2.3 : 0);
    const lw = Math.min(3.6, avail / n);
    const off = (k + 0.5) * lw;
    return travelRight ? off : -off;
  }
}
