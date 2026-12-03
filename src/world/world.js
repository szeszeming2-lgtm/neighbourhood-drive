// World manager: data loading, tile building, streaming, collisions, queries.
import * as THREE from 'three';
import { Projector, countryRules, fetchOverpass, fetchPOIs, parseOSM, Elevation } from '../geo/geo.js';
import { signOf, buildSigns } from './signs.js';
import { fetchVectorArea } from '../geo/vtiles.js';
import { RoadNetwork, isRoadWay, SPLAT_SERVICE } from './roads.js';
import { buildRoadMeshes } from './roadmesh.js';
import { HeightField, makeTerrainMaterial, paintSplat, buildTerrainMesh, landcover, isWater } from './terrain.js';
import { planBuilding, planFront, buildBuildings, roofImageryMaterial } from './buildings.js';
import { loadTileImagery, canopyGrid } from '../geo/imagery.js';
import { TreeKit, buildWater, waterMaterial } from './nature.js';
import { buildProps, updateSignals } from './props.js';
import { GeoBuf } from './geobuf.js';
import {
  SpatialHash, cleanRing, polyArea, polyCentroid, polyBounds, pointInPoly, segDist, mulberry32, idSeed, Budget, clamp,
} from '../util.js';

const T = 500;
const keyOf = (ix, iz) => ix + ',' + iz;

export class World {
  constructor({ place, quality, settings, onStatus }) {
    this.place = place;
    this.quality = quality;
    this.settings = settings;
    this.onStatus = onStatus || (() => {});
    this.proj = new Projector(place.lat, place.lon);
    this.rules = countryRules(place.cc);
    this.units = settings.units === 'auto' || !settings.units ? (this.rules.imperial ? 'mph' : 'kmh') : settings.units;
    this.elev = settings.terrain !== false ? new Elevation(15) : null;
    this.hf = new HeightField(this.proj, this.elev, T);
    this.heightAt = this.hf.heightAt;
    this.net = new RoadNetwork(this.rules);
    this.tiles = new Map();
    this.buildings = new Map();
    this.areas = new Map();
    this.lines = new Map(); // footways, driveways, tracks, rails
    this.barriers = new Map();
    this.waters = new Map();
    this.nodes = new Map();
    this.treeRows = new Map();
    this.bHash = new SpatialHash(40); // building centroids
    this.bPoly = new SpatialHash(24); // building polygons
    this.pois = new Map(); // named businesses for shop signs
    this.poiAbort = new AbortController();
    this.colliders = new SpatialHash(12);
    this.group = new THREE.Group();
    this.group.name = 'world';
    this.treeKit = new TreeKit(quality, settings.season || 'summer');
    this.coast = false;
    this.wet = false;
    this.time = 0;
    this.queue = [];
    this.loading = null;
    this.genHouses = 0;
    this.mode = settings.dataSource === 'tiles' ? 'tiles' : 'auto'; // 'auto' -> 'overpass' or 'tiles'
    this.vtSeen = new Set();
    this.oceanSeen = new Set();
    this.dynamic = []; // dynamic circle colliders (traffic) {x,z,r,vx,vz,obj}
    this.stats = { roadsKm: 0, buildings: 0, buildingsTagged: 0, genBuildings: 0, trees: 0, genTrees: 0, signals: 0, lamps: 0, genLamps: 0, parks: 0, parking: 0, water: 0, parked: 0 };
    this._s = {};
  }

  // ---------- loading ----------
  tileBBox(ix, iz, margin = 30) {
    const minX = ix * T - T / 2 - margin, minZ = iz * T - T / 2 - margin;
    return this.proj.bbox(minX, minZ, minX + T + 2 * margin, minZ + T + 2 * margin);
  }
  // Detailed OpenStreetMap data via Overpass, or the fast vector-tile fallback when Overpass is too slow.
  async fetchArea(minX, minZ, maxX, maxZ, { signal, onStatus, budgetMs = 16000 } = {}) {
    const bbox = this.proj.bbox(minX, minZ, maxX, maxZ);
    const viaTiles = async () => {
      onStatus?.({ fallback: true });
      this.mode = 'tiles';
      return fetchVectorArea(bbox, this.proj, this.vtSeen, signal);
    };
    if (this.mode === 'tiles') return viaTiles();
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const op = fetchOverpass(bbox, { signal: ac.signal, onStatus, timeoutMs: 40000 }).then((j) => ({ j }), (e) => ({ e }));
      const res = await Promise.race([op, new Promise((r) => setTimeout(() => r({ timeout: true }), budgetMs))]);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      if (res.j) {
        this.mode = 'overpass';
        const d = parseOSM(res.j, this.proj);
        // shop and office names arrive in the background and become signs when they land
        fetchPOIs(bbox, this.proj, this.poiAbort.signal).then((nodes) => !this.disposed && this.addPOIs(nodes, true)).catch(() => {});
        // Overpass only has coastlines as lines; take sea outlines from the vector tiles
        try {
          const sea = await fetchVectorArea(bbox, this.proj, this.oceanSeen, signal, null, { oceanOnly: true });
          d.ways.push(...sea.ways);
          d.rels.push(...sea.rels);
        } catch (e) { /* sea outlines are optional */ }
        return d;
      }
      ac.abort();
      return await viaTiles();
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  async loadInitial(signal) {
    // Fetch the centre tile first so driving can start quickly; the ring streams in afterwards.
    const t0 = performance.now();
    const ring = async (R) => {
      const minX = -R * T - T / 2 - 40, minZ = minX, maxX = R * T + T / 2 + 40, maxZ = maxX;
      return this.fetchArea(minX, minZ, maxX, maxZ, {
        signal,
        onStatus: (s) => {
          if (s.fallback) { this.onStatus({ step: 'data', detail: 'The detailed map servers are slow right now — using the fast backup map (OpenFreeMap)…' }); return; }
          const waited = (performance.now() - t0) / 1000;
          const busy = waited > 8 ? ' The free map servers are busy — switching to a backup soon if needed.' : '';
          this.onStatus({ step: 'data', detail: s.bytes ? `Downloading map data… ${(s.bytes / 1048576).toFixed(1)} MB` : s.busy ? `Map servers busy — retrying…${busy}` : `Asking map server ${s.tried || 1}…${busy}` });
        },
      });
    };
    this.onStatus({ step: 'data', detail: 'Contacting OpenStreetMap…' });
    const E = 1;
    const elevP = this.elev
      ? this.elev.ensure(this.proj.bbox(-E * T - T / 2 - 100, -E * T - T / 2 - 100, E * T + T / 2 + 100, E * T + T / 2 + 100), signal).catch((e) => {
          if (signal?.aborted) throw e;
          return false;
        })
      : Promise.resolve(true);
    let R = 0;
    let data = await ring(0);
    this.onStatus({ step: 'terrain', detail: 'Downloading terrain elevation…' });
    const elevOk = await elevP;
    if (this.elev && (!elevOk || this.elev.loaded === 0)) {
      this.terrainNote = 'Terrain data was unavailable, so the ground is shown flat.';
      if (this.elev.loaded === 0) this.hf.enabled = false;
    }
    this.hf.setOrigin();
    this.onStatus({ step: 'roads', detail: 'Reading streets and buildings…' });
    await new Promise((r) => setTimeout(r, 0));
    if (!data.ways.some((w) => isRoadWay(w.tags))) {
      // nothing drivable right here (e.g. a big park) — look a little wider before giving up
      this.onStatus({ step: 'data', detail: 'No streets right here — searching a wider area…' });
      R = 1;
      data = await ring(1);
    }
    for (let ix = -R; ix <= R; ix++) for (let iz = -R; iz <= R; iz++) this.hf.build(ix, iz);
    this.ingest(data);
    this.net.rebuild(this.heightAt, this.urbanAt);
    if (!this.net.edges.length) {
      const e = new Error('No drivable streets were found in OpenStreetMap near this place. Try an address in a town or city.');
      e.code = 'noroads';
      throw e;
    }
    const order = [];
    for (let ix = -R; ix <= R; ix++) for (let iz = -R; iz <= R; iz++) order.push([ix, iz]);
    order.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    let n = 0;
    for (const [ix, iz] of order) {
      const t = this.ensureTileObj(ix, iz);
      t.fetched = true;
      this.onStatus({ step: 'build', detail: `Building the neighbourhood… ${Math.round((n / order.length) * 100)}%`, frac: n / order.length });
      await this.buildTile(t);
      n++;
    }
    this.onStatus({ step: 'build', detail: 'Neighbourhood ready', frac: 1 });
  }
  ensureTileObj(ix, iz) {
    const k = keyOf(ix, iz);
    let t = this.tiles.get(k);
    if (!t) {
      t = { key: k, ix, iz, minX: ix * T - T / 2, minZ: iz * T - T / 2, built: false, fetched: false, group: null, colliderItems: [], props: null, roadSig: '' };
      this.tiles.set(k, t);
    }
    return t;
  }
  tileKeyAt(x, z) {
    return keyOf(Math.round(x / T), Math.round(z / T));
  }
  isLoadedAt(x, z) {
    const t = this.tiles.get(this.tileKeyAt(x, z));
    return !!(t && t.built);
  }

  ingest(d) {
    let added = this.net.addData(d.ways, d.nodes);
    for (const n of d.nodes) if (!this.nodes.has(n.id)) this.nodes.set(n.id, n);
    this.addPOIs(d.nodes, false);
    for (const w of d.ways) {
      const t = w.tags;
      if (t.natural === 'coastline') this.coast = true;
      if (t.highway && isRoadWay(t)) continue;
      if (t.building && t.building !== 'no' && t.building !== 'construction') {
        if (this.buildings.has(w.id)) continue;
        const ring = cleanRing(w.pts);
        if (ring.length < 3 || Math.abs(polyArea(ring)) < 6) continue;
        this.addBuilding({ id: w.id, tags: t, ring, inners: [] });
        continue;
      }
      if (t.highway) {
        if (this.lines.has(w.id)) continue;
        const hw = t.highway;
        let width = 0, wgt = null;
        if (t.area === 'yes') {
          const ring = cleanRing(w.pts);
          if (ring.length >= 3) this.areas.set(w.id, { id: w.id, tags: t, rings: [ring], w: [0, 1, 0], bb: polyBounds(ring) });
          continue;
        }
        if (hw === 'footway' || hw === 'path' || hw === 'cycleway' || hw === 'pedestrian' || hw === 'steps' || hw === 'bridleway') {
          const unpaved = /^(dirt|ground|grass|gravel|unpaved|earth|fine_gravel|compacted|sand|wood)$/.test(t.surface || '') || (hw === 'path' && !t.surface);
          width = hw === 'pedestrian' ? 4 : hw === 'cycleway' ? 2 : hw === 'path' ? 1.3 : 1.7;
          wgt = unpaved ? [0, 0, 0.8] : [0, 0.95, 0];
        } else if (hw === 'service' && SPLAT_SERVICE.has(t.service)) {
          width = t.service === 'parking_aisle' ? 5.5 : 3.2;
          wgt = t.service === 'parking_aisle' ? [1, 0, 0] : [0.3, 0.7, 0];
        } else if (hw === 'track') {
          width = 3;
          wgt = [0, 0, 0.85];
        }
        if (wgt) this.lines.set(w.id, { id: w.id, tags: t, pts: w.pts, width, w: wgt, bb: polyBounds(w.pts), driveway: t.service === 'driveway' });
        continue;
      }
      if (t.railway) {
        if (t.tunnel && t.tunnel !== 'no') continue;
        this.lines.set(w.id, { id: w.id, tags: t, pts: w.pts, width: 3.4, w: [0, 0.1, 0.75], bb: polyBounds(w.pts), rail: true });
        continue;
      }
      if (t.barrier) {
        if (!this.barriers.has(w.id)) this.barriers.set(w.id, { id: w.id, tags: t, pts: w.pts, bb: polyBounds(w.pts) });
        continue;
      }
      if (t.natural === 'tree_row') {
        this.treeRows.set(w.id, { id: w.id, pts: w.pts, bb: polyBounds(w.pts) });
        continue;
      }
      if (t.waterway && !t.tunnel && /^(river|stream|canal|ditch|drain)$/.test(t.waterway)) {
        const width = parseFloat(t.width) || { river: 12, canal: 8, stream: 2.5, ditch: 1.5, drain: 1.5 }[t.waterway];
        if (!this.waters.has(w.id)) this.waters.set(w.id, this.makeWaterLine(w.id, w.pts, width));
        continue;
      }
      const closed = w.pts.length > 3 && Math.hypot(w.pts[0][0] - w.pts[w.pts.length - 1][0], w.pts[0][1] - w.pts[w.pts.length - 1][1]) < 0.1;
      if (!closed) continue;
      const ring = cleanRing(w.pts);
      if (ring.length < 3) continue;
      if (isWater(t)) {
        if (!this.waters.has(w.id)) this.waters.set(w.id, this.makeWaterPoly(w.id, ring, [], t.sea === 'yes'));
        continue;
      }
      if (!this.areas.has(w.id)) this.areas.set(w.id, { id: w.id, tags: t, rings: [ring], w: landcover(t), bb: polyBounds(ring) });
    }
    for (const r of d.rels) {
      const t = r.tags;
      if (t.coast === 'yes') { this.coast = true; continue; }
      if (t.building) {
        r.outers.forEach((ring, i) => {
          const id = r.id * 100 + i + 0.5;
          if (this.buildings.has(id) || Math.abs(polyArea(ring)) < 6) return;
          const inners = r.inners.filter((h) => pointInPoly(h[0][0], h[0][1], ring));
          this.addBuilding({ id, tags: t, ring, inners });
        });
        continue;
      }
      if (isWater(t)) {
        r.outers.forEach((ring, i) => {
          const id = 'r' + r.id + ':' + i;
          if (!this.waters.has(id)) this.waters.set(id, this.makeWaterPoly(id, ring, r.inners.filter((h) => pointInPoly(h[0][0], h[0][1], ring)), t.sea === 'yes'));
        });
        continue;
      }
      const id = 'r' + r.id;
      if (this.areas.has(id)) continue;
      const rings = [...r.outers, ...r.inners];
      let bb = polyBounds(r.outers.flat());
      this.areas.set(id, { id, tags: t, rings, outers: r.outers, w: landcover(t), bb });
    }
    return added;
  }
  addBuilding(b) {
    const c = polyCentroid(b.ring);
    b.c = c;
    b.bb = polyBounds(b.ring);
    b.tile = this.tileKeyAt(c[0], c[1]);
    this.buildings.set(b.id, b);
    this.bHash.insert(b, c[0], c[1], c[0], c[1]);
    this.bPoly.insert(b, b.bb[0], b.bb[1], b.bb[2], b.bb[3]);
  }
  makeWaterPoly(id, ring, holes, sea = false) {
    const seaLevel = -this.hf.h0 + 0.05; // mean sea level in local metres
    let lv;
    if (sea) {
      lv = seaLevel;
      this.coast = true;
    } else {
      // robust shoreline height: low percentile of outline points that have real elevation loaded
      const hs = [];
      for (const p of ring) if (this.hf.covers(p[0], p[1])) hs.push(this.heightAt(p[0], p[1]));
      if (hs.length >= 3) {
        hs.sort((a, b) => a - b);
        lv = hs[Math.floor(hs.length * 0.2)];
      } else lv = seaLevel;
      if (lv < seaLevel) lv = seaLevel; // water never sits below the sea
    }
    return { id, ring, holes, sea, level: lv + 0.1, bb: polyBounds(ring) };
  }
  makeWaterLine(id, pts, width) {
    const hf = this.heightAt;
    return { id, line: true, pts, width, bb: polyBounds(pts).map((v, i) => (i < 2 ? v - width : v + width)), levelAt: (x, z) => hf(x, z) - 0.35 };
  }
  urbanAt = (x, z) => {
    let n = 0;
    this.bHash.query(x - 70, z - 70, x + 70, z + 70, (b) => {
      if (Math.abs(b.c[0] - x) < 70 && Math.abs(b.c[1] - z) < 70) n++;
      if (n >= 3) return false;
    });
    return n >= 3;
  };
  buildingAt(x, z, pad = 0) {
    let hit = null;
    this.bPoly.query(x - pad, z - pad, x + pad, z + pad, (b) => {
      if (x < b.bb[0] - pad || x > b.bb[2] + pad || z < b.bb[1] - pad || z > b.bb[3] + pad) return;
      if (pointInPoly(x, z, b.ring)) { hit = b; return false; }
      if (pad > 0) {
        for (let i = 0; i < b.ring.length; i++) {
          const a = b.ring[i], c = b.ring[(i + 1) % b.ring.length];
          if (segDist(x, z, a[0], a[1], c[0], c[1]).d < pad) { hit = b; return false; }
        }
      }
    });
    return hit;
  }
  canPlace = (x, z, r, prop) => {
    if (this.buildingAt(x, z, r)) return false;
    const s = this.net.surfaceAt(x, z, 1e6, this.heightAt, this._s);
    if (prop && s.kind === 1) return false;
    if (!prop) {
      let inJ = false;
      this.net.hash.query(x, z, x, z, (it) => {
        if (it.t === 1 && pointInPoly(x, z, it.poly)) { inJ = true; return false; }
      });
      if (inJ) return false;
    }
    return true;
  };

  // ---------- tile building ----------
  async buildTile(t) {
    const budget = new Budget(14);
    const q = this.quality, rules = this.rules, net = this.net, heightAt = this.heightAt;
    if (this.hf.enabled && !this.hf.grids.has(t.key)) this.hf.build(t.ix, t.iz);
    const group = new THREE.Group();
    group.name = 'tile ' + t.key;
    const inTile = (x, z) => x >= t.minX && x < t.minX + T && z >= t.minZ && z < t.minZ + T;
    const edges = net.edges.filter((e) => {
      const m = net.pointAt(e, e.len / 2);
      return inTile(m[0], m[1]);
    });
    const nodes = [...net.nodes.values()].filter((N) => inTile(N.x, N.z));
    t.roadSig = this.roadSignature(edges, nodes);
    const rnd = mulberry32(idSeed(t.ix * 7919 + t.iz * 104729 + 13, 1));
    // ---- buildings: plan + fronts + driveways ----
    const blds = [];
    for (const b of this.buildings.values()) if (b.tile === t.key) blds.push(b);
    const realDriveways = [...this.lines.values()].filter((l) => l.driveway && this.bbOverlap(l.bb, t, 40));
    const driveways = [];
    const nearRes = (b) => {
      const ne = net.nearestEdge(b.c[0], b.c[1], 45);
      return ne && (ne.e.kind === 'residential' || ne.e.kind === 'living_street' || ne.e.kind === 'unclassified');
    };
    for (const b of blds) {
      b.residential = b.residential ?? nearRes(b);
      b.plan = planBuilding(b, rules, this.place.lat);
    }
    // fill missing houses (generated) where the map has streets but no building outlines
    if (this.settings.fillHouses !== false) {
      let resLen = 0;
      for (const e of edges) if (e.kind === 'residential' || e.kind === 'living_street') resLen += e.len;
      const realHouses = blds.length;
      if (resLen > 150 && realHouses < resLen / 100) {
        const gen = this.generateHouses(edges, rnd);
        for (const b of gen) {
          b.plan = planBuilding(b, rules, this.place.lat);
          blds.push(b);
        }
        this.genHouses += gen.length;
      }
    }
    for (const b of blds) {
      const P = b.plan;
      P.front = null;
      P.garU = -1;
      if (!(P.houseLike || P.type === 'garage')) continue;
      const fr = planFront(b, P, net);
      if (!fr) continue;
      P.front = fr;
      const wantGarage = P.type === 'garage' || (P.houseLike && fr.L >= 9 && (rules.wideSuburbs ? rnd() < 0.8 : rnd() < 0.3));
      if (!wantGarage) continue;
      P.garU = P.type === 'garage' ? fr.L / 2 : Math.min(fr.L * 0.74, fr.L - 1.7);
      const a = b.ring[fr.i], c = b.ring[(fr.i + 1) % b.ring.length];
      const k = P.garU / fr.L;
      const dx = a[0] + (c[0] - a[0]) * k, dz = a[1] + (c[1] - a[1]) * k;
      if (realDriveways.some((l) => l.pts.some((p) => Math.hypot(p[0] - dx, p[1] - dz) < 14))) continue;
      const ne = net.nearestEdge(dx, dz, 40, (e) => e.kind !== 'service');
      if (!ne || ne.d < ne.e.hw + 1.5) continue;
      const ux = (dx - ne.x) / ne.d, uz = (dz - ne.z) / ne.d;
      const rx = ne.x + ux * (ne.e.hw - 0.1), rz = ne.z + uz * (ne.e.hw - 0.1);
      // driveway must not cross another building
      let blocked = false;
      for (let s = 0.2; s < 0.95; s += 0.15) {
        const px = dx + (rx - dx) * s, pz = dz + (rz - dz) * s;
        const hb = this.buildingAt(px, pz, 0);
        if (hb && hb !== b) { blocked = true; break; }
      }
      if (blocked) continue;
      const wx = -uz * 1.6, wz = ux * 1.6;
      const ex = dx + fr.ox * 0.05, ez = dz + fr.oz * 0.05;
      driveways.push({ poly: [[ex + wx, ez + wz], [rx + wx, rz + wz], [rx - wx, rz - wz], [ex - wx, ez - wz]], rx, rz, dx, dz });
    }
    await budget.tick();
    // ---- splat ----
    const areas = [...this.areas.values()].filter((a) => a.w && this.bbOverlap(a.bb, t, 0));
    const lines = [...this.lines.values()].filter((l) => this.bbOverlap(l.bb, t, 10));
    const splatLines = lines.map((l) => ({ pts: l.pts, width: l.width, w: l.w }));
    for (const e of edges) if (!e.curbs && !e.dirt) splatLines.push({ pts: e.pts, width: e.hw * 2 + 1.6, w: [0, 0, 0.55] });
    for (const e of edges) if (e.dirt) splatLines.push({ pts: e.pts, width: e.hw * 2 + 0.6, w: [0, 0, 0.9] });
    const splat = paintSplat(q.splatRes, t.minX, t.minZ, T, areas, splatLines, driveways.map((d) => d.poly));
    // real aerial photo (optional, never blocks for long)
    let img = null;
    if (this.settings.imagery !== false) {
      try {
        img = await Promise.race([
          loadTileImagery(this.proj, t.minX, t.minZ, T, q.imgRes, q.imgZoom),
          new Promise((r) => setTimeout(() => r(null), 12000)),
        ]);
      } catch (e) {
        img = null;
      }
      if (!img) this.imageryMissing = (this.imageryMissing || 0) + 1;
    }
    const splatData = splat.ctx.getImageData(0, 0, splat.res, splat.res).data;
    const isGround = (x, z) => {
      const px = Math.floor(((x - t.minX) / T) * splat.res), pz = Math.floor(((z - t.minZ) / T) * splat.res);
      if (px < 0 || pz < 0 || px >= splat.res || pz >= splat.res) return true;
      const i = (pz * splat.res + px) * 4;
      return splatData[i] < 70 && splatData[i + 1] < 70;
    };
    await budget.tick();
    // ---- terrain ----
    const waters = [...this.waters.values()].filter((w) => this.bbOverlap(w.bb, t, 20));
    const tmat = makeTerrainMaterial(splat.tex, t.minX, t.minZ, T, img ? img.tex : null);
    const terrain = buildTerrainMesh(t.minX, t.minZ, T, q.terrainStep, heightAt, net, waters, tmat);
    terrain.userData.splat = splat.tex;
    terrain.userData.img = img ? img.tex : null;
    group.add(terrain);
    t.terrain = terrain;
    await budget.tick();
    // ---- roads ----
    const roads = buildRoadMeshes(net, edges, nodes, heightAt, rules);
    roads.traverse((o) => { if (o.isMesh) o.userData.dataCat = o.name === 'sidewalks' ? 'mixed' : 'real'; });
    group.add(roads);
    t.roads = roads;
    await budget.tick();
    // ---- buildings ----
    const bm = buildBuildings(blds, net, heightAt, rules, this.place.lat, driveways);
    if (img) {
      bm.group.traverse((o) => {
        if (o.isMesh && (o.name === 'roofs' || o.name === 'flatroofs')) o.material = roofImageryMaterial(o.material, img.tex, t.minX, t.minZ, T);
      });
    }
    group.add(bm.group);
    t.blds = blds;
    this.buildTileSigns(t, group);
    t.colliderItems = [];
    for (const s of bm.colliders) this.addSeg(t, s);
    await budget.tick();
    // ---- vegetation ----
    const trees = this.planTrees(t, edges, blds, driveways, isGround, rnd, img);
    if (trees.length) group.add(this.treeKit.build(trees, this.place.lat));
    for (const tr of trees) if (tr.v !== 'bush' && tr.v !== 'hedge') this.addCircle(t, tr.x, tr.z, 0.3 * tr.s + 0.05);
    await budget.tick();
    // ---- props ----
    const realNodes = [];
    for (const n of this.nodes.values()) if (inTile(n.x, n.z)) realNodes.push(n);
    const barriers = [...this.barriers.values()].filter((b) => this.bbOverlap(b.bb, t, 0) && inTile(b.pts[0][0], b.pts[0][1]));
    const lots = areas.filter((a) => a.tags.amenity === 'parking' && a.rings.length === 1 && inTile(...polyCentroid(a.rings[0])));
    const props = buildProps({
      net, edges, nodes, heightAt, rules, quality: q, realNodes, driveways, canPlace: this.canPlace, tileKey: t.key,
      barriers, parkingLots: lots.map((a) => ({ ring: a.rings[0] })), speedUnits: this.units,
    });
    group.add(props.group);
    for (const s of props.colliders.segs) this.addSeg(t, s);
    for (const s of props.colliders.carSegs) this.addSeg(t, s, true);
    for (const c of props.colliders.circles) this.addCircle(t, c[0], c[1], c[2]);
    t.props = props;
    t.lamps = props.lamps;
    // ---- water + rails ----
    // lakes are drawn by the tile holding their centre; sea outlines are clipped to each tile
    const wlist = [];
    for (const w of waters) {
      if (w.line) wlist.push(w);
      else {
        const ring = clipRect(w.ring, t.minX, t.minZ, t.minX + T, t.minZ + T);
        if (ring.length >= 3) wlist.push({ ...w, ring, holes: (w.holes || []).map((h) => clipRect(h, t.minX, t.minZ, t.minX + T, t.minZ + T)).filter((h) => h.length >= 3) });
      }
    }
    const wmesh = buildWater(wlist);
    if (wmesh) group.add(wmesh);
    const rails = this.buildRails(lines.filter((l) => l.rail));
    if (rails) group.add(rails);
    // ---- stats ----
    t.stats = {
      buildings: blds.filter((b) => !b.generated).length,
      buildingsTagged: blds.filter((b) => !b.generated && !b.plan.est).length,
      genBuildings: blds.filter((b) => b.generated).length,
      trees: trees.filter((x) => !x.gen && x.v !== 'bush' && !x.img).length,
      imgTrees: t.imgTrees || 0,
      imagery: img ? 1 : 0,
      genTrees: trees.filter((x) => x.gen && x.v !== 'bush').length,
      roadsKm: edges.reduce((s, e) => s + e.len, 0) / 1000,
      signals: nodes.filter((N) => N.signal).length,
      lamps: realNodes.filter((n) => n.tags.highway === 'street_lamp').length,
      genLamps: props.lamps.length - realNodes.filter((n) => n.tags.highway === 'street_lamp').length,
      parks: areas.filter((a) => a.tags.leisure === 'park' && inTile(...polyCentroid(a.rings[0]))).length,
      parking: lots.length,
      water: waters.length,
    };
    if (t.group) this.disposeGroup(t.group);
    t.group = group;
    t.built = true;
    this.group.add(group);
    this.recountStats();
  }
  roadSignature(edges, nodes) {
    let s = edges.length + ':' + nodes.length + ':';
    let h = 0;
    for (const e of edges) h = (h * 31 + e.len * 10 + e.a.ends.length * 7 + e.b.ends.length * 13) % 1e9;
    return s + h;
  }
  bbOverlap(bb, t, m) {
    return !(bb[2] < t.minX - m || bb[0] > t.minX + T + m || bb[3] < t.minZ - m || bb[1] > t.minZ + T + m);
  }
  addSeg(t, s, soft = false) {
    const it = { t: 0, ax: s[0], az: s[1], bx: s[2], bz: s[3], tile: t.key, soft };
    this.colliders.insert(it, Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3]));
    t.colliderItems.push(it);
  }
  addCircle(t, x, z, r) {
    const it = { t: 1, x, z, r, tile: t.key };
    this.colliders.insert(it, x - r, z - r, x + r, z + r);
    t.colliderItems.push(it);
  }
  recountStats() {
    const s = { roadsKm: 0, buildings: 0, buildingsTagged: 0, genBuildings: 0, trees: 0, imgTrees: 0, imagery: 0, genTrees: 0, signals: 0, lamps: 0, genLamps: 0, parks: 0, parking: 0, water: 0 };
    for (const t of this.tiles.values()) if (t.stats) for (const k in s) s[k] += t.stats[k] || 0;
    s.signs = 0;
    for (const t of this.tiles.values()) s.signs += t.signCount || 0;
    this.stats = s;
  }

  generateHouses(edges, rnd) {
    const out = [];
    let id = -1e9 - Math.floor(rnd() * 1e6);
    const parks = [...this.areas.values()].filter((a) => a.tags.leisure || a.tags.amenity === 'parking' || a.tags.landuse === 'cemetery' || a.tags.natural);
    for (const e of edges) {
      if (!(e.kind === 'residential' || e.kind === 'living_street') || e.len < 30) continue;
      for (const sg of [1, -1]) {
        for (let s = e.setA + 10 + rnd() * 6; s < e.len - e.setB - 10; s += 17 + rnd() * 5) {
          const f = this.net.frameAt(e, s);
          const rx = -f.tz * sg, rz = f.tx * sg;
          const w = 9.5 + rnd() * 3.5, d = 8.5 + rnd() * 3;
          const off = e.hw + (e.sw.r || e.sw.l ? e.verge + e.swW : 1) + 6 + rnd() * 4;
          const cx = f.x + rx * (off + d / 2), cz = f.z + rz * (off + d / 2);
          const ne = this.net.nearestEdge(cx, cz, d + 12, (o) => o !== e);
          if (ne && ne.d < ne.e.hw + d / 2 + 3) continue;
          const corners = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([a, b]) => [cx + f.tx * a + rx * b, cz + f.tz * a + rz * b]);
          if (corners.some((p) => this.buildingAt(p[0], p[1], 1.5)) || this.buildingAt(cx, cz, 4)) continue;
          if (parks.some((a) => a.bb[0] <= cx && a.bb[2] >= cx && a.bb[1] <= cz && a.bb[3] >= cz && a.rings.some((r) => pointInPoly(cx, cz, r)))) continue;
          if ([...this.waters.values()].some((wt) => !wt.line && pointInPoly(cx, cz, wt.ring))) continue;
          const b = { id: id--, tags: { building: 'house' }, ring: corners, inners: [], generated: true, residential: true };
          this.addBuilding(b);
          out.push(b);
        }
      }
    }
    return out;
  }

  planTrees(t, edges, blds, driveways, isGround, rnd, img = null) {
    const q = this.quality, kit = this.treeKit, lat = this.place.lat;
    const items = [];
    const H = this.heightAt;
    const inTile = (x, z) => x >= t.minX && x < t.minX + T && z >= t.minZ && z < t.minZ + T;
    const okSpot = (x, z, r) => isGround(x, z) && !this.buildingAt(x, z, r) && this.net.surfaceAt(x, z, 1e6, H, this._s).kind === 0 && !this.inWater(x, z);
    const add = (v, x, z, s, gen, extra = {}) => items.push({ v, x, y: H(x, z) - 0.1, z, s, rot: rnd() * Math.PI * 2, gen, ...extra });
    // real mapped trees
    for (const n of this.nodes.values()) {
      if (n.tags.natural !== 'tree' || !inTile(n.x, n.z)) continue;
      const v = kit.pick(lat, rnd, n.tags);
      const hTag = parseFloat(n.tags.height);
      const s = hTag ? clamp(hTag / (v === 'small' ? 4.6 : v === 'conifer' ? 13 : v === 'palm' ? 10 : 9.5), 0.4, 2.2) : 0.8 + rnd() * 0.45;
      add(v, n.x, n.z, s, false);
    }
    // tree rows (positions estimated along a mapped line)
    for (const r of this.treeRows.values()) {
      if (!this.bbOverlap(r.bb, t, 0)) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 0; s < L; s += 8) {
          const x = a[0] + ((b[0] - a[0]) * s) / L, z = a[1] + ((b[1] - a[1]) * s) / L;
          if (inTile(x, z)) add(kit.pick(lat, rnd), x, z, 0.8 + rnd() * 0.4, true);
        }
      }
    }
    const density = q.treeDensity;
    // trees where the aerial photo shows real canopies
    let imgTrees = 0;
    if (img) {
      const cg = canopyGrid(img, T, 2);
      const N = cg.N, G2 = cg.grid;
      const cells = [];
      for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) if (G2[j * N + i] > 0.5) cells.push([G2[j * N + i] + rnd() * 0.2, i, j]);
      cells.sort((a, b) => b[0] - a[0]);
      const placed = new SpatialHash(8);
      const maxN = Math.round(2600 * density);
      for (const [, i, j] of cells) {
        if (imgTrees >= maxN) break;
        const x = t.minX + (i + 0.5) * 2, z = t.minZ + (j + 0.5) * 2;
        let near = false;
        placed.query(x - 5, z - 5, x + 5, z + 5, (p) => { if (Math.hypot(p.x - x, p.z - z) < 5) { near = true; return false; } });
        if (near) continue;
        if (this.buildingAt(x, z, 1.5) || this.net.surfaceAt(x, z, 1e6, H, this._s).kind === 1 || this.inWater(x, z)) continue;
        // canopy size from how much canopy surrounds this cell
        let c = 0;
        for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
          const jj = j + dj, ii = i + di;
          if (jj >= 0 && ii >= 0 && jj < N && ii < N && G2[jj * N + ii] > 0.4) c++;
        }
        const s = clamp(0.45 + c * 0.04, 0.5, 1.45);
        const it = { x, z };
        placed.insert(it, x, z, x, z);
        add(kit.pick(lat, rnd), x, z, s, false, { img: true });
        imgTrees++;
      }
    }
    t.imgTrees = imgTrees;
    const useRandomTrees = imgTrees < 12;
    // woods / forests / parks
    for (const a of this.areas.values()) {
      const tg = a.tags;
      const wood = tg.natural === 'wood' || tg.landuse === 'forest';
      const park = tg.leisure === 'park' || tg.leisure === 'garden' || tg.landuse === 'recreation_ground' || tg.landuse === 'village_green' || tg.leisure === 'nature_reserve' || tg.natural === 'scrub';
      if (!wood && !park) continue;
      if (!useRandomTrees && tg.natural !== 'scrub') continue;
      if (!this.bbOverlap(a.bb, t, 0)) continue;
      const x0 = Math.max(a.bb[0], t.minX), x1 = Math.min(a.bb[2], t.minX + T), z0 = Math.max(a.bb[1], t.minZ), z1 = Math.min(a.bb[3], t.minZ + T);
      const area = Math.max(0, x1 - x0) * Math.max(0, z1 - z0);
      const per = wood ? 70 : tg.natural === 'scrub' ? 120 : 420;
      let n = Math.min(Math.floor((area / per) * density), wood ? 2600 : 500);
      const outers = a.outers || [a.rings[0]];
      const inners = a.outers ? a.rings.slice(a.outers.length) : a.rings.slice(1);
      for (let i = 0; i < n * 2 && n > 0; i++) {
        const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0);
        if (!outers.some((r) => pointInPoly(x, z, r)) || inners.some((r) => pointInPoly(x, z, r))) continue;
        if (!okSpot(x, z, 2)) continue;
        const v = wood ? (Math.abs(lat) > 40 && rnd() < 0.45 ? 'conifer' : kit.pick(lat, rnd)) : tg.natural === 'scrub' ? 'bush' : kit.pick(lat, rnd);
        add(v, x, z, v === 'bush' ? 1 + rnd() * 0.8 : 0.75 + rnd() * 0.5, true);
        n--;
      }
    }
    // street trees on residential roads (generated)
    for (const e of edges) {
      if (!useRandomTrees) break;
      if (!e.urban || !(e.kind === 'residential' || e.kind === 'tertiary' || e.kind === 'living_street')) continue;
      for (const sg of [1, -1]) {
        const hasSw = sg > 0 ? e.sw.r : e.sw.l;
        const off = hasSw ? (e.verge >= 1 ? e.hw + e.verge * 0.5 : e.hw + e.verge + e.swW + 1.6) : e.hw + 2.2;
        for (let s = e.setA + 8 + rnd() * 8; s < e.len - e.setB - 6; s += 11 + rnd() * 9) {
          if (rnd() > 0.55 * density) continue;
          const f = this.net.frameAt(e, s);
          const x = f.x - f.tz * sg * off, z = f.z + f.tx * sg * off;
          if (driveways.some((d) => Math.hypot(d.rx - x, d.rz - z) < 6)) continue;
          if (!isGround(x, z) || this.buildingAt(x, z, 3) || this.net.surfaceAt(x, z, 1e6, H, this._s).kind === 1) continue;
          add(rnd() < 0.2 ? 'small' : kit.pick(lat, rnd), x, z, 0.65 + rnd() * 0.5, true);
        }
      }
    }
    // yard trees + foundation bushes (generated)
    for (const b of blds) {
      const P = b.plan;
      if (!P.houseLike) continue;
      const fr = P.front;
      if (fr) {
        const a = b.ring[fr.i], c = b.ring[(fr.i + 1) % b.ring.length];
        const nb = Math.floor(fr.L / 3.2);
        for (let i = 0; i < nb; i++) {
          if (rnd() < 0.45) continue;
          const k = (i + 0.5) / nb;
          const x = a[0] + (c[0] - a[0]) * k + fr.ox * 0.9, z = a[1] + (c[1] - a[1]) * k + fr.oz * 0.9;
          if (P.garU > 0 && Math.abs(k * fr.L - P.garU) < 2.2) continue;
          if (!isGround(x, z)) continue;
          add('bush', x, z, 0.7 + rnd() * 0.5, true, { sy: 0.9 });
        }
        if (useRandomTrees && rnd() < 0.65 * density) {
          // backyard tree
          const d = 7 + rnd() * 6;
          const x = b.c[0] - fr.ox * d + (rnd() - 0.5) * 6, z = b.c[1] - fr.oz * d + (rnd() - 0.5) * 6;
          if (okSpot(x, z, 3)) add(kit.pick(lat, rnd), x, z, 0.75 + rnd() * 0.45, true);
        }
        if (useRandomTrees && rnd() < 0.35 * density) {
          const d = 5 + rnd() * 3;
          const x = fr.mx + fr.ox * d + (rnd() - 0.5) * 4, z = fr.mz + fr.oz * d + (rnd() - 0.5) * 4;
          if (okSpot(x, z, 2.5) && !driveways.some((dd) => Math.hypot(dd.dx - x, dd.dz - z) < 6)) add(rnd() < 0.5 ? 'small' : kit.pick(lat, rnd), x, z, 0.6 + rnd() * 0.3, true);
        }
      }
    }
    // hedges (real lines)
    for (const h of this.barriers.values()) {
      if (h.tags.barrier !== 'hedge' || !this.bbOverlap(h.bb, t, 0) || !inTile(h.pts[0][0], h.pts[0][1])) continue;
      for (let i = 0; i < h.pts.length - 1; i++) {
        const a = h.pts[i], b = h.pts[i + 1];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 0; s < L; s += 0.9) {
          const x = a[0] + ((b[0] - a[0]) * s) / L, z = a[1] + ((b[1] - a[1]) * s) / L;
          items.push({ v: 'bush', x, y: H(x, z) - 0.2, z, s: 1.05, sy: 1.5, rot: rnd() * 6.28, gen: false });
        }
      }
    }
    return items;
  }
  inWater(x, z) {
    for (const w of this.waters.values()) {
      if (x < w.bb[0] || x > w.bb[2] || z < w.bb[1] || z > w.bb[3]) continue;
      if (w.line) {
        for (let i = 0; i < w.pts.length - 1; i++) if (segDist(x, z, w.pts[i][0], w.pts[i][1], w.pts[i + 1][0], w.pts[i + 1][1]).d < w.width / 2 + 1) return true;
      } else if (pointInPoly(x, z, w.ring)) return true;
    }
    return false;
  }
  buildRails(lines) {
    if (!lines.length) return null;
    const G = new GeoBuf({ uv: false });
    for (const l of lines) {
      for (let i = 0; i < l.pts.length - 1; i++) {
        const a = l.pts[i], b = l.pts[i + 1];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.1) continue;
        const nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L;
        for (const o of [-0.72, 0.72]) {
          const ha = this.heightAt(a[0], a[1]) + 0.14, hb = this.heightAt(b[0], b[1]) + 0.14;
          const p = [[a[0] + nx * (o - 0.04), ha, a[1] + nz * (o - 0.04)], [b[0] + nx * (o - 0.04), hb, b[1] + nz * (o - 0.04)], [b[0] + nx * (o + 0.04), hb, b[1] + nz * (o + 0.04)], [a[0] + nx * (o + 0.04), ha, a[1] + nz * (o + 0.04)]];
          const id = p.map((q) => G.v(q[0], q[1], q[2]));
          G.quadUp(id[0], id[1], id[2], id[3]);
        }
      }
    }
    const m = new THREE.Mesh(G.build(false), new THREE.MeshStandardMaterial({ color: 0x8a8580, metalness: 0.9, roughness: 0.35 }));
    m.userData.dataCat = 'real';
    m.receiveShadow = true;
    return m;
  }
  addSea() {
    if (this.sea) return;
    const lvl = -this.hf.h0 + 0.15;
    const g = new THREE.PlaneGeometry(12000, 12000);
    g.rotateX(-Math.PI / 2);
    this.sea = new THREE.Mesh(g, waterMaterial());
    this.sea.position.y = lvl;
    this.sea.userData.dataCat = 'real';
    this.sea.receiveShadow = true;
    this.group.add(this.sea);
  }
  disposeGroup(g) {
    this.group.remove(g);
    g.traverse((o) => {
      if (o.isMesh || o.isInstancedMesh) {
        if (o.geometry && o.geometry.userData.tile) o.geometry.dispose();
        if (o.isInstancedMesh) o.dispose();
        if (o.material && o.material.userData && o.material.userData.tileMat) o.material.dispose();
        if (o.name === 'sign-faces' && o.material.map) o.material.map.dispose();
        if (o.name === 'terrain') {
          o.material.dispose();
          if (o.userData.splat) o.userData.splat.dispose();
          if (o.userData.img) o.userData.img.dispose();
        }
      }
    });
  }
  unloadTile(t) {
    if (!t.built) return;
    for (const it of t.colliderItems) this.colliders.remove(it);
    t.colliderItems = [];
    if (t.group) this.disposeGroup(t.group);
    t.group = null;
    t.built = false;
    t.props = null;
    t.signs = null;
    t.signCount = 0;
    t.lamps = [];
  }

  // ---------- streaming ----------
  update(px, pz, camX, camZ, viewDist) {
    const pix = Math.round(px / T), piz = Math.round(pz / T);
    const ring = this.quality.ring || 1;
    const want = [];
    for (let dx = -ring; dx <= ring; dx++)
      for (let dz = -ring; dz <= ring; dz++) {
        const ix = pix + dx, iz = piz + dz;
        const t = this.tiles.get(keyOf(ix, iz));
        if (!t || !t.built) want.push([ix, iz, Math.hypot(ix * T - px, iz * T - pz)]);
      }
    want.sort((a, b) => a[2] - b[2]);
    const now = performance.now();
    const ready = want.filter(([ix, iz]) => {
      const t = this.tiles.get(keyOf(ix, iz));
      return !(t && t.failedAt && now - t.failedAt < 15000);
    });
    if (!this.loading && ready.length) {
      const [ix, iz] = ready[0];
      // batch unfetched neighbours in the same row or column into one request (up to 3 tiles)
      const batch = [[ix, iz]];
      const unfetched = (x, z) => { const t = this.tiles.get(keyOf(x, z)); return !t || !t.fetched; };
      if (unfetched(ix, iz)) {
        for (const [ax, az] of [[0, 1], [1, 0]]) {
          const line = ready.filter(([x, z]) => (ax ? z === iz : x === ix) && Math.abs(ax ? x - ix : z - iz) === 1 && unfetched(x, z));
          if (line.length) { batch.push(...line.slice(0, 2)); break; }
        }
      }
      this.loading = this.streamTiles(batch).catch((e) => {
        console.warn('tile load failed', e);
        for (const [x, z] of batch) this.ensureTileObj(x, z).failedAt = performance.now();
        this.onStatus({ toast: 'Could not load more streets right now — retrying soon.' });
      }).finally(() => { this.loading = null; });
    }
    // unload far tiles, toggle visibility
    for (const t of this.tiles.values()) {
      if (!t.built) continue;
      const d = Math.max(Math.abs(t.ix - pix), Math.abs(t.iz - piz));
      if (d > ring + 1) { this.unloadTile(t); continue; }
      const cx = t.ix * T, cz = t.iz * T;
      const dist = Math.max(0, Math.hypot(cx - camX, cz - camZ) - T * 0.72);
      t.group.visible = dist < viewDist;
    }
  }
  async streamTiles(batch) {
    const tiles = batch.map(([ix, iz]) => this.ensureTileObj(ix, iz));
    const need = tiles.filter((t) => !t.fetched);
    if (need.length) {
      this.onStatus({ streaming: true });
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const t of need) {
        minX = Math.min(minX, t.minX); minZ = Math.min(minZ, t.minZ);
        maxX = Math.max(maxX, t.minX + T); maxZ = Math.max(maxZ, t.minZ + T);
      }
      const elevP = this.elev ? this.elev.ensure(this.proj.bbox(minX - 90, minZ - 90, maxX + 90, maxZ + 90)).catch(() => false) : null;
      try {
        const data = await this.fetchArea(minX - 40, minZ - 40, maxX + 40, maxZ + 40, { budgetMs: 20000 });
        if (elevP) await elevP;
        for (const t of need) this.hf.build(t.ix, t.iz);
        this.ingest(data);
        for (const t of need) t.fetched = true;
        this.net.rebuild(this.heightAt, this.urbanAt);
        this.refreshNeighbourRoads(need);
      } finally {
        this.onStatus({ streaming: false });
      }
    }
    for (const t of tiles) {
      if (!t.built) await this.buildTile(t);
    }
  }
  // ---------- shop signs ----------
  addPOIs(nodes, refresh) {
    const touched = new Set();
    for (const n of nodes) {
      if (this.pois.has(n.id) || n.x === undefined) continue;
      const s = signOf(n.tags);
      if (!s) continue;
      const p = { x: n.x, z: n.z, s, host: null };
      this.pois.set(n.id, p);
      if (refresh) {
        const h = this.hostOf(p);
        if (h) touched.add(h.tile);
      }
    }
    for (const k of touched) {
      const t = this.tiles.get(k);
      if (t && t.built && t.blds) this.buildTileSigns(t);
    }
  }
  // The mapped building a business is in (or right next to); never a generated house.
  hostOf(p) {
    if (p.host) return p.host;
    let best = null, bd = 14;
    this.bPoly.query(p.x - 14, p.z - 14, p.x + 14, p.z + 14, (b) => {
      if (b.generated || !b.ring) return;
      if (pointInPoly(p.x, p.z, b.ring)) { best = b; bd = -1; return; }
      if (bd < 0) return;
      for (let i = 0; i < b.ring.length; i++) {
        const a = b.ring[i], c = b.ring[(i + 1) % b.ring.length];
        const d = segDist(p.x, p.z, a[0], a[1], c[0], c[1]).d;
        if (d < bd) { bd = d; best = b; }
      }
    });
    if (best) p.host = best;
    return best;
  }
  buildTileSigns(t, grp = t.group) {
    if (!grp) return;
    const entries = [];
    const owned = new Set();
    for (const b of t.blds || []) {
      if (b.generated) continue;
      const s = signOf(b.tags);
      if (!s) continue;
      const c = polyCentroid(b.ring);
      entries.push({ s, x: c[0], z: c[1], b, own: true });
      owned.add(b.id + '|' + s.text);
    }
    for (const p of this.pois.values()) {
      if (p.x < t.minX - 20 || p.x > t.minX + T + 20 || p.z < t.minZ - 20 || p.z > t.minZ + T + 20) continue;
      const b = this.hostOf(p);
      if (!b || b.tile !== t.key || b.base === undefined || owned.has(b.id + '|' + p.s.text)) continue;
      entries.push({ s: p.s, x: p.x, z: p.z, b });
    }
    if (t.signs) {
      grp.remove(t.signs);
      t.signs.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); if (o.name === 'sign-faces') { o.material.map?.dispose(); o.material.dispose(); } } });
      t.signs = null;
    }
    const g = buildSigns(entries, (x, z) => this.net.nearestEdge(x, z, 40, (e) => e.kind !== 'service' && e.kind !== 'footway'));
    t.signCount = g ? g.userData.count : 0;
    if (g) {
      grp.add(g);
      t.signs = g;
      grp.userData.prDone = false; // photoreal mode hides these too
      if (this.dataViewHook) this.dataViewHook(g);
    }
    this.stats.signs = [...this.tiles.values()].reduce((n, x) => n + (x.signCount || 0), 0);
  }
  refreshNeighbourRoads(newTiles) {
    for (const o of this.tiles.values()) {
      if (!o.built || newTiles.includes(o)) continue;
      if (!newTiles.some((t) => Math.max(Math.abs(o.ix - t.ix), Math.abs(o.iz - t.iz)) <= 1)) continue;
      const inT = (x, z) => x >= o.minX && x < o.minX + T && z >= o.minZ && z < o.minZ + T;
      const edges = this.net.edges.filter((e) => { const m = this.net.pointAt(e, e.len / 2); return inT(m[0], m[1]); });
      const nodes = [...this.net.nodes.values()].filter((N) => inT(N.x, N.z));
      const sig = this.roadSignature(edges, nodes);
      if (sig === o.roadSig) continue;
      const old = o.roads;
      const nr = buildRoadMeshes(this.net, edges, nodes, this.heightAt, this.rules);
      if (old) { o.group.remove(old); old.traverse((x) => x.isMesh && x.geometry.dispose()); }
      nr.traverse((m) => { if (m.isMesh) m.userData.dataCat = m.name === 'sidewalks' ? 'mixed' : 'real'; });
      o.group.add(nr);
      o.roads = nr;
      o.roadSig = sig;
      o.group.userData.prDone = false; // photoreal mode must restyle the new road meshes
    }
  }

  // ---------- queries ----------
  // Highest solid surface at (x,z): ground, road, bridge deck or a building roof.
  groundOrRoof(x, z, fromY) {
    const street = this.net.surfaceAt(x, z, 1e6, this.heightAt, this._s).h;
    let h = street;
    this.bPoly.query(x, z, x, z, (b) => {
      if (b.top !== undefined && b.top > h && x >= b.bb[0] && x <= b.bb[2] && z >= b.bb[1] && z <= b.bb[3] && pointInPoly(x, z, b.ring)) h = b.top;
    });
    // photorealistic mode: real roofs and trees from Google's mesh (looked up from above the mapped roof,
    // so flying beside a building still counts as hitting its wall)
    if (this.photoTop) {
      const ph = this.photoTop(x, z, Math.max(fromY ?? -1e9, h + 2, street + 2));
      if (ph !== null) return ph > street + 0.8 ? ph : street;
    }
    return h;
  }
  // Water surface height at (x,z), or null on land.
  waterLevelAt(x, z) {
    for (const w of this.waters.values()) {
      if (x < w.bb[0] || x > w.bb[2] || z < w.bb[1] || z > w.bb[3]) continue;
      if (w.line) {
        if (w.width < 5) continue;
        for (let i = 0; i < w.pts.length - 1; i++) {
          if (segDist(x, z, w.pts[i][0], w.pts[i][1], w.pts[i + 1][0], w.pts[i + 1][1]).d < w.width / 2 - 0.5) return w.levelAt(x, z);
        }
      } else if (pointInPoly(x, z, w.ring) && !(w.holes || []).some((h) => pointInPoly(x, z, h))) return w.level;
    }
    if (this.sea) {
      const sl = this.sea.position.y;
      if (this.heightAt(x, z) < sl - 0.4) return sl;
    }
    return null;
  }
  // Nearest open water to launch a boat from.
  findWaterSpawn(px, pz) {
    const cands = [];
    const roomy = (x, z) => {
      if (!this.isLoadedAt(x, z)) return false;
      for (let a = 0; a < 8; a++) for (const r of [5, 11]) if (this.waterLevelAt(x + Math.cos((a * Math.PI) / 4) * r, z + Math.sin((a * Math.PI) / 4) * r) === null) return false;
      return this.waterLevelAt(x, z) !== null;
    };
    for (const w of this.waters.values()) {
      if (w.line) {
        if (w.width < 8) continue;
        for (let i = 0; i < w.pts.length - 1; i += 3) {
          const x = (w.pts[i][0] + w.pts[i + 1][0]) / 2, z = (w.pts[i][1] + w.pts[i + 1][1]) / 2;
          cands.push([x, z, Math.atan2(w.pts[i + 1][0] - w.pts[i][0], w.pts[i + 1][1] - w.pts[i][1])]);
        }
      } else {
        const c = polyCentroid(w.ring);
        cands.push([c[0], c[1], 0]);
        for (let i = 0; i < w.ring.length; i += Math.max(1, Math.floor(w.ring.length / 16))) {
          const p = w.ring[i];
          for (const k of [0.15, 0.3, 0.5]) cands.push([p[0] + (c[0] - p[0]) * k, p[1] + (c[1] - p[1]) * k, Math.atan2(c[0] - p[0], c[1] - p[1])]);
        }
      }
    }
    if (this.sea) {
      for (let r = 40; r <= 3000; r += 40)
        for (let a = 0; a < 24; a++) {
          const x = px + Math.cos((a / 24) * Math.PI * 2) * r, z = pz + Math.sin((a / 24) * Math.PI * 2) * r;
          if (this.heightAt(x, z) < this.sea.position.y - 1.5) cands.push([x, z, Math.atan2(x - px, z - pz)]);
        }
    }
    // plus a ring search around the player for any open water
    for (let r = 20; r <= 1500; r += 25)
      for (let a = 0; a < 20; a++) {
        const x = px + Math.cos((a / 20) * Math.PI * 2) * r, z = pz + Math.sin((a / 20) * Math.PI * 2) * r;
        if (this.waterLevelAt(x, z) !== null) cands.push([x, z, Math.atan2(x - px, z - pz)]);
      }
    cands.sort((a, b) => Math.hypot(a[0] - px, a[1] - pz) - Math.hypot(b[0] - px, b[1] - pz));
    for (const [x, z, h] of cands) {
      if (Math.hypot(x - px, z - pz) > 4000) break;
      if (roomy(x, z)) return { x, z, heading: h, level: this.waterLevelAt(x, z) };
    }
    return null;
  }
  surfaceAt = (x, z, yRef, out) => this.net.surfaceAt(x, z, yRef, this.heightAt, out);
  lampsNear(x, z, n) {
    const list = [];
    for (const t of this.tiles.values()) {
      if (!t.built || !t.lamps) continue;
      if (Math.abs(t.ix * T - x) > T * 1.2 || Math.abs(t.iz * T - z) > T * 1.2) continue;
      for (const l of t.lamps) {
        const d = (l[0] - x) ** 2 + (l[2] - z) ** 2;
        if (d < 160 * 160) list.push([d, l]);
      }
    }
    list.sort((a, b) => a[0] - b[0]);
    return list.slice(0, n).map((x) => x[1]);
  }
  updateSignals(time) {
    for (const t of this.tiles.values()) if (t.built && t.props) updateSignals(t.props, this.net, time);
  }
  streetAt(x, z) {
    const ne = this.net.nearestEdge(x, z, 30);
    if (!ne) return null;
    const e = ne.e;
    const kinds = { residential: 'Residential street', service: 'Service road', primary: 'Main road', secondary: 'Main road', tertiary: 'Road', unclassified: 'Road', living_street: 'Living street', motorway: 'Motorway', trunk: 'Highway', link: 'Slip road' };
    return { name: e.name || kinds[e.kind] || 'Road', named: !!e.name, e, speed: e.speedTagged ? e.speed : null, speedLabel: e.speedLabel };
  }
  findSpawn(x = 0, z = 0) {
    const good = (e) => !e.private && e.kind !== 'motorway' && e.kind !== 'trunk' && e.kind !== 'link' && e.len > 25 && !e.bridge;
    let ne = this.net.nearestEdge(x, z, 400, (e) => good(e) && e.kind !== 'service');
    if (!ne) ne = this.net.nearestEdge(x, z, 800, good) || this.net.nearestEdge(x, z, 2000);
    if (!ne) return null;
    const e = ne.e;
    const s = clamp(ne.s, e.setA + 6, e.len - e.setB - 6);
    const f = this.net.frameAt(e, clamp(s, 0, e.len));
    const off = this.net.laneOffset(e, 1, 0);
    const px = f.x - f.tz * off, pz = f.z + f.tx * off;
    return { x: px, z: pz, heading: Math.atan2(f.tx, f.tz), e, s };
  }
  snapToRoad(x, z) {
    const ne = this.net.nearestEdge(x, z, 300, (e) => e.kind !== 'motorway');
    if (!ne) return null;
    const e = ne.e;
    const s = clamp(ne.s, Math.min(e.setA + 3, e.len / 2), Math.max(e.len - e.setB - 3, e.len / 2));
    const f = this.net.frameAt(e, s);
    const off = this.net.laneOffset(e, 1, 0);
    return { x: f.x - f.tz * off, z: f.z + f.tx * off, heading: Math.atan2(f.tx, f.tz) };
  }

  // Vehicle collisions with static colliders + dynamic traffic circles.
  collide(veh) {
    const s = veh.spec;
    const fwd = veh.forward(new THREE.Vector3());
    const r = s.W * 0.5;
    const origin = veh.origin(new THREE.Vector3());
    const offs = [s.L / 2 - r, 0, -(s.L / 2 - r)];
    const yMid = origin.y + s.H * 0.4;
    for (const o of offs) {
      const cx = origin.x + fwd.x * o, cz = origin.z + fwd.z * o;
      let best = null;
      const onlySolid = !!this.photoreal;
      this.colliders.query(cx - r, cz - r, cx + r, cz + r, (it) => {
        let nx, nz, d, px, pz;
        // generated props aren't in the photo mesh; our parked cars are, when clean streets shows them
        if (onlySolid && (it.t === 1 || (it.soft && !this.photoClean))) return;
        if (it.t === 0) {
          const q = segDist(cx, cz, it.ax, it.az, it.bx, it.bz);
          if (q.d >= r) return;
          d = q.d;
          px = q.cx;
          pz = q.cz;
          if (d < 1e-4) { nx = -fwd.x; nz = -fwd.z; }
          else { nx = (cx - px) / d; nz = (cz - pz) / d; }
          const depth = r - d;
          if (!best || depth > best.depth) best = { nx, nz, depth, px, pz };
        } else {
          const dx = cx - it.x, dz = cz - it.z;
          d = Math.hypot(dx, dz);
          if (d >= r + it.r) return;
          nx = dx / (d || 1);
          nz = dz / (d || 1);
          const depth = r + it.r - d;
          if (!best || depth > best.depth) best = { nx, nz, depth, px: it.x + nx * it.r, pz: it.z + nz * it.r };
        }
      });
      for (const dyn of this.dynamic) {
        const dx = cx - dyn.x, dz = cz - dyn.z;
        const d = Math.hypot(dx, dz);
        if (d >= r + dyn.r || d < 1e-4) continue;
        const depth = r + dyn.r - d;
        const nx = dx / d, nz = dz / d;
        const imp = veh.resolveContact(nx, nz, depth * 0.8, dyn.x + nx * dyn.r, yMid, dyn.z + nz * dyn.r, new THREE.Vector3(dyn.vx || 0, 0, dyn.vz || 0));
        if (dyn.onHit) dyn.onHit(imp, -nx, -nz);
      }
      if (best) veh.resolveContact(best.nx, best.nz, best.depth, best.px, yMid, best.pz, null);
    }
  }
  // Ray/segment test for the camera: returns fraction [0..1] of first building hit
  cameraBlock(ax, az, bx, bz) {
    let tmin = 1;
    const minx = Math.min(ax, bx), maxx = Math.max(ax, bx), minz = Math.min(az, bz), maxz = Math.max(az, bz);
    this.bPoly.query(minx, minz, maxx, maxz, (b) => {
      const ring = b.ring;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const t = segSeg(ax, az, bx, bz, p[0], p[1], q[0], q[1]);
        if (t !== null && t < tmin) tmin = t;
      }
    });
    return tmin;
  }
  dispose() {
    this.disposed = true;
    this.poiAbort.abort();
    for (const t of this.tiles.values()) this.unloadTile(t);
    if (this.sea) this.group.remove(this.sea);
  }
}

// Sutherland–Hodgman clip of a polygon ring to an axis-aligned rectangle.
function clipRect(ring, x0, z0, x1, z1) {
  let pts = ring;
  const tests = [(p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= z0, (p) => p[1] <= z1];
  const cut = [
    (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])],
    (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])],
    (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0],
    (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1],
  ];
  for (let k = 0; k < 4 && pts.length; k++) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
      const ci = tests[k](cur), pi = tests[k](prev);
      if (ci) { if (!pi) out.push(cut[k](prev, cur)); out.push(cur); }
      else if (pi) out.push(cut[k](prev, cur));
    }
    pts = out;
  }
  return pts;
}

function segSeg(ax, az, bx, bz, cx, cz, dx, dz) {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den;
  const u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
