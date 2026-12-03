// Geographic helpers: local projection, geocoding (Photon / Nominatim),
// OpenStreetMap data via Overpass, terrain elevation tiles.
import { cleanRing, sleep } from '../util.js';

const R = 6378137;
const DEG = Math.PI / 180;

// Local tangent-plane projection: x = metres east, z = metres SOUTH (three.js: -z is north).
export class Projector {
  constructor(lat0, lon0) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    this.kx = R * DEG * Math.cos(lat0 * DEG);
    this.kz = R * DEG;
  }
  toLocal(lat, lon) {
    return [(lon - this.lon0) * this.kx, -(lat - this.lat0) * this.kz];
  }
  toLatLon(x, z) {
    return [this.lat0 - z / this.kz, this.lon0 + x / this.kx];
  }
  bbox(minX, minZ, maxX, maxZ) {
    const [n, w] = this.toLatLon(minX, minZ);
    const [s, e] = this.toLatLon(maxX, maxZ);
    return { s, w, n, e };
  }
}

// ---------------- country conventions ----------------
const LHT = new Set('GB IE IM JE GG MT CY AU NZ JP IN PK BD LK NP BT MV TH MY SG BN ID TL HK MO ZA NA BW ZW ZM MZ MW TZ KE UG LS SZ MU SC JM BS BB TT GY SR AG DM GD KN LC VC FJ PG SB TO WS KI TV NR CK NU VG VI KY BM AI MS TC FK SH'.split(' '));
const YELLOW = new Set('US CA MX BR AR CL CO PE VE EC BO PY UY CR PA GT HN SV NI DO PR NO FI'.split(' '));
const MPH = new Set('US GB LR MM PR VI GU AS MP IM JE GG FK BS BZ KY TC AI MS VG AG DM GD KN LC VC WS'.split(' '));
const WIDE = new Set('US CA AU NZ'.split(' '));
export function countryRules(cc) {
  cc = (cc || '').toUpperCase();
  return {
    cc,
    leftHand: LHT.has(cc),
    yellowCentre: YELLOW.has(cc),
    imperial: MPH.has(cc),
    wideSuburbs: WIDE.has(cc),
    usSigns: cc === 'US' || cc === 'CA' || cc === 'MX',
  };
}

// ---------------- geocoding ----------------
function photonLabel(p) {
  const line1 = [p.housenumber, p.street].filter(Boolean).join(' ') || p.name || '';
  const place = p.city || p.town || p.village || p.district || p.locality || p.county || '';
  const parts = [line1, p.name && line1 !== p.name && !p.street ? '' : '', place, p.state, p.country];
  const seen = new Set();
  return parts.filter((x) => x && !seen.has(x) && seen.add(x)).join(', ');
}
function photonToPlace(f) {
  const p = f.properties || {};
  const [lon, lat] = f.geometry.coordinates;
  return {
    label: photonLabel(p),
    main: [p.housenumber, p.street].filter(Boolean).join(' ') || p.name || p.city || 'Place',
    sub: [p.district || p.locality, p.city || p.town || p.village, p.state, p.country].filter(Boolean).join(', '),
    area: p.district || p.locality || p.city || p.town || p.village || p.county || '',
    lat,
    lon,
    cc: (p.countrycode || '').toUpperCase(),
    kind: p.osm_value || p.type || '',
  };
}
export async function suggestPlaces(q, signal) {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '6');
  const lang = (navigator.language || 'en').slice(0, 2);
  if (['en', 'de', 'fr', 'it'].includes(lang)) u.searchParams.set('lang', lang);
  const r = await fetch(u, { signal });
  if (!r.ok) throw new Error('Search service error ' + r.status);
  const j = await r.json();
  return (j.features || []).filter((f) => f.geometry && f.geometry.coordinates).map(photonToPlace);
}
async function nominatim(q, signal) {
  const u = new URL('https://nominatim.openstreetmap.org/search');
  u.searchParams.set('format', 'jsonv2');
  u.searchParams.set('addressdetails', '1');
  u.searchParams.set('limit', '1');
  u.searchParams.set('q', q);
  const r = await fetch(u, { signal });
  if (!r.ok) throw new Error('Search service error ' + r.status);
  const j = await r.json();
  return j.map((x) => {
    const a = x.address || {};
    return {
      label: x.display_name,
      main: [a.house_number, a.road].filter(Boolean).join(' ') || x.name || x.display_name.split(',')[0],
      sub: [a.suburb, a.city || a.town || a.village, a.state, a.country].filter(Boolean).join(', '),
      area: a.suburb || a.neighbourhood || a.city || a.town || a.village || '',
      lat: +x.lat,
      lon: +x.lon,
      cc: (a.country_code || '').toUpperCase(),
      kind: x.type,
    };
  });
}
export async function geocode(q, signal) {
  let res = [];
  try {
    res = await suggestPlaces(q, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  if (!res.length) {
    try {
      res = await nominatim(q, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new Error('The address search service could not be reached. Check your connection and try again.');
    }
  }
  return res[0] || null;
}
export async function reverseGeocode(lat, lon, signal) {
  try {
    const u = new URL('https://photon.komoot.io/reverse');
    u.searchParams.set('lat', lat.toFixed(6));
    u.searchParams.set('lon', lon.toFixed(6));
    const r = await fetch(u, { signal });
    const j = await r.json();
    const f = (j.features || [])[0];
    if (f) {
      const p = photonToPlace(f);
      p.lat = lat;
      p.lon = lon;
      return p;
    }
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  return { label: 'Current location', main: 'Current location', sub: '', area: '', lat, lon, cc: '', kind: '' };
}

// ---------------- Overpass ----------------
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
export function overpassQuery(b) {
  const bb = `(${b.s.toFixed(6)},${b.w.toFixed(6)},${b.n.toFixed(6)},${b.e.toFixed(6)})`;
  return `[out:json][timeout:25][maxsize:67108864];
(
  way["highway"]${bb};
  way["building"]${bb};
  relation["building"]${bb};
  way["landuse"]${bb};
  way["leisure"]${bb};
  way["natural"]${bb};
  way["amenity"~"^(parking|school|hospital|university|college|kindergarten|place_of_worship)$"]${bb};
  way["waterway"]${bb};
  way["barrier"~"^(fence|wall|hedge|retaining_wall|guard_rail)$"]${bb};
  way["railway"~"^(rail|light_rail|tram)$"]${bb};
  way["man_made"="pier"]${bb};
  relation["type"="multipolygon"]["landuse"]${bb};
  relation["type"="multipolygon"]["leisure"]${bb};
  relation["type"="multipolygon"]["natural"~"^(water|wood|scrub|grassland|beach|sand)$"]${bb};
  relation["type"="multipolygon"]["amenity"="parking"]${bb};
  node["highway"~"^(traffic_signals|stop|give_way|street_lamp|crossing|turning_circle|bus_stop|mini_roundabout)$"]${bb};
  node["natural"="tree"]${bb};
  node["emergency"="fire_hydrant"]${bb};
  node["amenity"~"^(bench|post_box|waste_basket)$"]${bb};
);
out geom qt;`;
}

// Named businesses for shop signs: asked for separately, after the map, so it never slows the drive.
export function poiQuery(b) {
  const bb = `(${b.s.toFixed(6)},${b.w.toFixed(6)},${b.n.toFixed(6)},${b.e.toFixed(6)})`;
  return `[out:json][timeout:20];
(
  node["shop"]${bb};
  node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bank|pharmacy|dentist|doctors|clinic|ice_cream|veterinary|library|post_office|cinema|theatre|nightclub|childcare)$"]${bb};
  node["healthcare"]${bb};
  node["office"]["name"]${bb};
  node["craft"]["name"]${bb};
  node["tourism"~"^(hotel|motel|guest_house|hostel)$"]${bb};
);
out qt;`;
}
export async function fetchPOIs(bbox, proj, signal) {
  const j = await fetchOverpass(bbox, { signal, timeoutMs: 25000, query: poiQuery(bbox), tries: 1 });
  return parseOSM(j, proj).nodes;
}

export class MapDataError extends Error {}

// Test-only: a local caching proxy can be supplied with ?op=http://localhost:PORT/ (localhost only).
const DEV_OP = (() => {
  try {
    const u = new URL(location.href).searchParams.get('op');
    return u && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/$/.test(u) ? u + 'api/interpreter' : null;
  } catch (e) {
    return null;
  }
})();

// One attempt against one server. Resolves with parsed JSON or rejects.
async function tryEndpoint(ep, q, signal, onBytes) {
  const host = new URL(ep).host;
  const r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), signal });
  if (!r.ok) throw new MapDataError(`${host} answered ${r.status}`);
  let text;
  if (r.body && r.body.getReader) {
    const reader = r.body.getReader();
    const chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      onBytes(host, n);
    }
    const all = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    text = new TextDecoder().decode(all);
  } else text = await r.text();
  const j = JSON.parse(text);
  if (j.remark && /error|timed out|out of memory/i.test(j.remark) && !(j.elements && j.elements.length)) {
    throw new MapDataError(`${host}: ${j.remark.slice(0, 120)}`);
  }
  return j;
}

// Hedged requests: ask one server; if it is slow, also ask the next (max 3 at once);
// a fast failure moves straight on. First good answer wins and the rest are cancelled.
function hedged(order, q, signal, onStatus, timeoutMs, round) {
  return new Promise((resolve, reject) => {
    let idx = 0, active = 0, done = false, lastErr = null;
    const ctrls = new Set();
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      for (const c of ctrls) c.abort();
      signal?.removeEventListener('abort', onAbort);
      fn(v);
    };
    const onAbort = () => finish(reject, new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', onAbort);
    const startNext = () => {
      if (done) return;
      if (idx >= order.length || active >= 3) {
        if (active === 0) finish(reject, lastErr || new MapDataError('no server answered'));
        return;
      }
      const ep = order[idx++];
      active++;
      const ctrl = new AbortController();
      ctrls.add(ctrl);
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const hedge = setTimeout(startNext, 6000);
      onStatus?.({ server: new URL(ep).host, round, bytes: 0, tried: idx });
      tryEndpoint(ep, q, ctrl.signal, (host, n) => onStatus?.({ server: host, round, bytes: n, tried: idx }))
        .then((j) => {
          try { sessionStorage.setItem('nd.op', ep); } catch (e) { /* ignore */ }
          finish(resolve, j);
        }, (e) => {
          lastErr = e.name === 'AbortError' ? new MapDataError(`${new URL(ep).host} took too long`) : e;
          clearTimeout(hedge);
          active--;
          startNext();
        })
        .finally(() => { clearTimeout(timer); ctrls.delete(ctrl); });
    };
    startNext();
  });
}

export async function fetchOverpass(bbox, { signal, onStatus, timeoutMs = 50000, query = null, tries = 3 } = {}) {
  const q = query || overpassQuery(bbox);
  let order = DEV_OP ? [DEV_OP] : [...ENDPOINTS];
  let pref = null;
  try { pref = sessionStorage.getItem('nd.op'); } catch (e) { /* ignore */ }
  if (!DEV_OP && pref && order.includes(pref)) order = [pref, ...order.filter((x) => x !== pref)];
  let lastErr = null;
  for (let round = 0; round < tries; round++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      return await hedged(order, q, signal, onStatus, timeoutMs, round);
    } catch (e) {
      if (signal?.aborted || e.name === 'AbortError') throw e;
      lastErr = e;
    }
    onStatus?.({ server: 'retrying', round: round + 1, bytes: 0, busy: true });
    await sleep(2500 * (round + 1));
  }
  throw new MapDataError(
    'The OpenStreetMap data servers are busy or unreachable right now' + (lastErr ? ` (${lastErr.message})` : '') + '.'
  );
}

// Join member ways of a multipolygon into closed rings.
function assembleRings(segs) {
  const rings = [];
  const pool = segs.filter((s) => s.length > 1).map((s) => s.slice());
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05;
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (!same(ring[0], ring[ring.length - 1]) && guard++ < 500) {
      const end = ring[ring.length - 1];
      let found = -1, rev = false;
      for (let i = 0; i < pool.length; i++) {
        if (same(pool[i][0], end)) { found = i; break; }
        if (same(pool[i][pool[i].length - 1], end)) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      const s = pool.splice(found, 1)[0];
      if (rev) s.reverse();
      ring = ring.concat(s.slice(1));
    }
    if (same(ring[0], ring[ring.length - 1]) && ring.length > 3) rings.push(cleanRing(ring));
  }
  return rings;
}

export function parseOSM(json, proj) {
  const ways = [], nodes = [], rels = [];
  for (const el of json.elements || []) {
    if (el.type === 'node') {
      if (!el.tags) continue;
      const [x, z] = proj.toLocal(el.lat, el.lon);
      nodes.push({ id: el.id, tags: el.tags, x, z });
    } else if (el.type === 'way') {
      if (!el.geometry || el.geometry.some((g) => !g)) continue;
      const pts = el.geometry.map((g) => proj.toLocal(g.lat, g.lon));
      ways.push({ id: el.id, tags: el.tags || {}, nodes: el.nodes || [], pts });
    } else if (el.type === 'relation') {
      const outer = [], inner = [];
      for (const m of el.members || []) {
        if (m.type !== 'way' || !m.geometry || m.geometry.some((g) => !g)) continue;
        const pts = m.geometry.map((g) => proj.toLocal(g.lat, g.lon));
        (m.role === 'inner' ? inner : outer).push(pts);
      }
      const outers = assembleRings(outer).filter((r) => r.length >= 3 && r.length < 20000);
      if (!outers.length) continue;
      rels.push({ id: el.id, tags: el.tags || {}, outers, inners: assembleRings(inner) });
    }
  }
  return { ways, nodes, rels };
}

// ---------------- elevation (Terrarium tiles, AWS open data) ----------------
export class Elevation {
  constructor(zoom = 15) {
    this.z = zoom;
    this.tiles = new Map();
    this.failures = 0;
    this.loaded = 0;
  }
  tileXY(lat, lon) {
    const n = 2 ** this.z;
    const x = ((lon + 180) / 360) * n;
    const s = Math.sin(lat * DEG);
    const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    return [x, y];
  }
  async ensure(b, signal) {
    const [x0, y0] = this.tileXY(b.n, b.w);
    const [x1, y1] = this.tileXY(b.s, b.e);
    const jobs = [];
    for (let tx = Math.floor(x0); tx <= Math.floor(x1); tx++)
      for (let ty = Math.floor(y0); ty <= Math.floor(y1); ty++) {
        const k = tx + ',' + ty;
        if (this.tiles.has(k)) continue;
        const p = this.fetchTile(tx, ty, signal).then(
          (d) => this.tiles.set(k, d),
          (e) => {
            if (signal?.aborted) throw e;
            this.failures++;
            this.tiles.delete(k);
          }
        );
        this.tiles.set(k, p);
        jobs.push(p);
      }
    await Promise.all(jobs);
    return this.failures === 0;
  }
  async fetchTile(tx, ty, signal) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${this.z}/${tx}/${ty}.png`;
    let lastE;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(url, { signal, mode: 'cors' });
        if (!r.ok) throw new Error('elevation ' + r.status);
        const blob = await r.blob();
        const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        const px = ctx.getImageData(0, 0, 256, 256).data;
        const h = new Float32Array(256 * 256);
        for (let i = 0; i < h.length; i++) h[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
        this.loaded++;
        return h;
      } catch (e) {
        if (signal?.aborted) throw e;
        lastE = e;
        await sleep(400 * (attempt + 1));
      }
    }
    throw lastE;
  }
  px(gx, gy) {
    const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256);
    const t = this.tiles.get(tx + ',' + ty);
    if (!t || !(t instanceof Float32Array)) return NaN;
    return t[(gy - ty * 256) * 256 + (gx - tx * 256)];
  }
  sample(lat, lon) {
    const [x, y] = this.tileXY(lat, lon);
    const fx = x * 256 - 0.5, fy = y * 256 - 0.5;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const ax = fx - ix, ay = fy - iy;
    const a = this.px(ix, iy), b = this.px(ix + 1, iy), c = this.px(ix, iy + 1), d = this.px(ix + 1, iy + 1);
    if (Number.isNaN(a + b + c + d)) {
      const v = [a, b, c, d].filter((q) => !Number.isNaN(q));
      return v.length ? v.reduce((s, q) => s + q, 0) / v.length : NaN;
    }
    return (a * (1 - ax) + b * ax) * (1 - ay) + (c * (1 - ax) + d * ax) * ay;
  }
}
