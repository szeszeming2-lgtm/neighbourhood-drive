// Buildings from OSM footprints: walls with a procedural facade shader
// (windows, doors, garage doors, siding/brick), pitched or flat roofs.
import * as THREE from 'three';
import { GeoBuf } from './geobuf.js';
import { shingleTex, flatRoofTex } from './textures.js';
import { cleanRing, polyArea, polyCentroid, minAreaRect, insetPolygon, polySelfIntersects, mulberry32, idSeed, clamp, pointInPoly } from '../util.js';

export const facadeGlobals = { uNight: { value: 0 } };

// Hybrid photorealistic mode: the game's own buildings are drawn only near the car (Google's beyond).
// uHyb = (carX, carZ, radius, on). The 12 m dithered edge is the exact complement of the photo shader's.
export const hybridGlobals = { uHyb: { value: new THREE.Vector4(0, 0, 0, 0) } };
export const HYB_EDGE = 16; // metres of dithered blend at the edge of the radius
export function hybridize(sh) {
  sh.uniforms.uHyb = hybridGlobals.uHyb;
  sh.vertexShader = 'varying vec3 vHybW;\n' + sh.vertexShader.replace(/#include\s*<project_vertex>/, (m) => m + `
  {
    vec4 hybP = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      hybP = instanceMatrix * hybP;
    #endif
    vHybW = (modelMatrix * hybP).xyz;
  }`);
  sh.fragmentShader = 'uniform vec4 uHyb;\nvarying vec3 vHybW;\n' + sh.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, (m) => m + `
  if (uHyb.w > 0.5) {
    float hybD = distance(vHybW.xz, uHyb.xy);
    float hybE = smoothstep(uHyb.z - ${HYB_EDGE.toFixed(1)}, uHyb.z, hybD);
    if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < hybE) discard;
  }
`);
}
// Add the near-the-car limit to any standard material (chained with its own shader hook).
export function hybridizeMaterial(m) {
  if (!m || m.userData.hyb) return;
  m.userData.hyb = true;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    if (!sh.vertexShader.includes('vHybW')) hybridize(sh);
  };
  m.customProgramCacheKey = function () { return (prevKey ? prevKey.call(this) : '') + '|hyb'; };
  m.needsUpdate = true;
}

const HOUSE = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'residential', 'cabin', 'farm', 'hut', 'static_caravan', 'villa', 'duplex', 'townhouse']);
const SMALL = new Set(['garage', 'shed', 'carport', 'garages', 'kiosk', 'hut', 'greenhouse', 'storage_tank', 'toilets']);

let MATS = null;
export function buildingMaterials() {
  if (MATS) return MATS;
  const walls = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  walls.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, facadeGlobals);
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aUvF; attribute vec4 aFac; attribute vec4 aFac2;
varying vec2 vUvF; varying vec4 vFac; varying vec4 vFac2;`
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUvF = aUvF; vFac = aFac; vFac2 = aFac2;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vUvF; varying vec4 vFac; varying vec4 vFac2;
uniform float uNight;
float fRough; float fMetal; vec3 fEmis;
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 facade(vec3 col){
  float style = vFac.x, seed = vFac.y, eave = vFac.z, doorU = vFac.w;
  float garU = vFac2.x, fh = vFac2.y, L = vFac2.z;
  float u = vUvF.x, v = vUvF.y;
  fRough = 0.88; fMetal = 0.0; fEmis = vec3(0.0);
  // wall material pattern (style 7 = brick ground floor with siding above, white trim between)
  float fwV = fwidth(v), fwU = fwidth(u);
  bool mixed = style > 6.5;
  float st = style;
  if (mixed) {
    if (v < fh + 0.02) { col = vec3(0.52, 0.28, 0.2) * (0.82 + 0.3 * seed); st = 1.0; } else st = 0.0;
  }
  if (st < 0.5) { float l = fract(v / 0.21); col *= mix(0.86 + 0.14 * smoothstep(0.0, 0.2, l), 0.93, smoothstep(0.035, 0.09, fwV)); }
  else if (st < 1.5) {
    float row = floor(v / 0.077); float off = mod(row, 2.0) * 0.115;
    float bu = fract((u + off) / 0.23), bv = fract(v / 0.077);
    float bh = h12(vec2(floor((u + off) / 0.23), row) + seed * 17.0);
    float mortar = max(step(bu, 0.05), step(bv, 0.13));
    float far = smoothstep(0.022, 0.055, max(fwU, fwV));
    col *= mix(mix(0.78 + 0.34 * bh, 1.45, mortar), 0.97 + 0.08 * h12(vec2(floor(u / 0.9), floor(v / 0.45)) + seed), far);
  } else if (st > 3.5 && st < 4.5) { col *= mix(0.9 + 0.1 * sin(u * 25.13), 0.9, smoothstep(0.04, 0.1, fwU)); fMetal = 0.25; fRough = 0.6; }
  else { col *= 0.95 + 0.08 * h12(floor(vec2(u, v) * 6.0)); }
  if (mixed && abs(v - fh - 0.06) < 0.1) col = vec3(0.9, 0.89, 0.85);
  // foundation band
  if (v < 0.32 && (style < 3.0 || mixed)) col = vec3(0.42, 0.41, 0.39) * (0.9 + 0.1 * h12(floor(vec2(u, v) * 9.0)));
  bool house = style < 2.5 || mixed;
  float nb = floor(L / (style > 2.5 && style < 3.5 ? 1.5 : (house ? 3.4 : 3.0)));
  if (nb < 1.0 || v > eave - 0.25 || v < 0.0) return col;
  float bay = L / nb;
  float bi = floor(u / bay), fu = fract(u / bay);
  float fi = floor(v / fh), fv = fract(v / fh);
  vec3 frameCol = house ? vec3(0.93, 0.93, 0.9) : vec3(0.18, 0.19, 0.2);
  // door
  if (doorU > 0.0 && abs(u - doorU) < 0.55 && v < 2.15) {
    vec3 dc = mix(vec3(0.42, 0.12, 0.1), vec3(0.12, 0.16, 0.28), step(0.5, seed));
    dc = mix(dc, vec3(0.88), step(0.8, fract(seed * 7.3)));
    if (abs(u - doorU) > 0.47 || v > 2.07) dc = frameCol;
    fRough = 0.5;
    return dc;
  }
  // garage door
  if (garU > 0.0 && abs(u - garU) < 1.35 && v < 2.25) {
    if (abs(u - garU) > 1.27 || v > 2.17) return frameCol;
    float pnl = fract(v / 0.54);
    fRough = 0.5;
    return vec3(0.86, 0.86, 0.84) * (0.86 + 0.14 * smoothstep(0.0, 0.08, pnl)) * (0.95 + 0.05 * step(0.5, fract(u * 2.0)));
  }
  if (fi < 1.0 && ((doorU > 0.0 && abs(u - doorU) < 1.4) || (garU > 0.0 && abs(u - garU) < 2.1))) return col;
  bool shop = ((style > 4.5 && style < 5.5) || (mixed && seed > 0.45)) && fi < 1.0;
  bool garage = style > 5.5 && style < 6.5;
  if (garage) return col;
  float wx0, wx1, wy0, wy1;
  if (shop) { wx0 = 0.06; wx1 = 0.94; wy0 = 0.04; wy1 = 0.72; }
  else if (style > 2.5 && style < 3.5) { wx0 = 0.04; wx1 = 0.96; wy0 = 0.16; wy1 = 0.96; }
  else if (style > 3.5 && style < 4.5) { if (mod(bi, 3.0) != 1.0) return col; wx0 = 0.15; wx1 = 0.85; wy0 = 0.55; wy1 = 0.82; }
  else { wx0 = house ? 0.3 : 0.24; wx1 = 1.0 - wx0; wy0 = 0.3; wy1 = 0.82; }
  if (shop && fv > 0.78 && fv < 0.95) return vec3(0.1, 0.12, 0.14) + 0.6 * vec3(h12(vec2(seed, 3.0)), h12(vec2(seed, 5.0)), h12(vec2(seed, 9.0))) * 0.4;
  float fw = 0.045 * bay;
  if (fu > wx0 && fu < wx1 && fv > wy0 && fv < wy1) {
    // shutters on some houses
    bool frame = fu < wx0 + 0.035 || fu > wx1 - 0.035 || fv < wy0 + 0.04 || fv > wy1 - 0.04;
    bool mull = house && (abs(fu - 0.5) < 0.012 || abs(fv - (wy0 + wy1) * 0.5) < 0.014);
    if (frame || mull) { fRough = 0.6; return frameCol; }
    float lit = h12(vec2(bi + seed * 31.0, fi + seed * 7.0));
    float on = step(lit, 0.42) * uNight;
    vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.9, 1.0), step(0.8, fract(lit * 13.0)));
    fEmis = warm * on * (0.7 + 0.6 * fract(lit * 5.0)) * 1.6;
    fRough = 0.04;
    fMetal = 0.0;
    return mix(vec3(0.05, 0.065, 0.08), vec3(0.16, 0.18, 0.2), h12(vec2(bi, fi) + seed));
  }
  if (house && seed > 0.55 && style < 0.5 && fv > wy0 && fv < wy1 && ((fu > wx0 - 0.11 && fu < wx0 - 0.01) || (fu < wx1 + 0.11 && fu > wx1 + 0.01))) {
    float lv = fract(fv * 18.0);
    return vec3(0.1, 0.14, 0.12) * (0.8 + 0.4 * step(0.5, lv));
  }
  // sill shadow
  if (fu > wx0 && fu < wx1 && fv < wy0 && fv > wy0 - 0.03) col *= 0.7;
  return col;
}`
      )
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = facade(diffuseColor.rgb);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = fMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fEmis;');
    hybridize(sh);
  };
  walls.customProgramCacheKey = () => 'facade-v3';
  const roof = new THREE.MeshStandardMaterial({ map: shingleTex(), vertexColors: true, roughness: 0.92 });
  const flat = new THREE.MeshStandardMaterial({ map: flatRoofTex(), vertexColors: true, roughness: 0.95 });
  roof.onBeforeCompile = hybridize;
  roof.customProgramCacheKey = () => 'roof-h1';
  flat.onBeforeCompile = hybridize;
  flat.customProgramCacheKey = () => 'flat-h1';
  MATS = { walls, roof, flat };
  return MATS;
}

const SIDING = ['#efede6', '#e9dfc6', '#dccbac', '#cfd1cf', '#b9c6cc', '#bcc2aa', '#e7d6a0', '#d7d0c4', '#a9b6b9', '#f3f1ea'];
const RENDER = ['#e9e3d6', '#ddd3bf', '#d3c6ad', '#f0ece2', '#cdbfa8', '#e3d2b4', '#c8c6c0'];
const BRICK = ['#9c5a44', '#8a4c3a', '#a86b4e', '#7e4a3c', '#b07a5c', '#8f6450'];
const COMM = ['#cfcac0', '#b9b4aa', '#d8d2c4', '#a8a8a6', '#c4b8a4', '#e0ddd5'];
const ROOFS = ['#3f4044', '#4b4c50', '#55493f', '#35363a', '#5d5a56', '#4a3f38'];
const TILE_ROOFS = ['#9b4f36', '#a85c3f', '#8b4a36'];

function colorFrom(tag, fallback) {
  if (tag) {
    try {
      const c = new THREE.Color();
      c.setStyle(tag.trim().toLowerCase().replace(/\s+/g, ''));
      return c;
    } catch (e) { /* fall through */ }
  }
  return new THREE.Color(fallback);
}
function num(v) {
  if (!v) return 0;
  const m = /([\d.]+)/.exec(v);
  return m ? parseFloat(m[1]) : 0;
}

// Classify + measure a building (shared by mesh building, colliders and the stats panel).
// Per-tile roof material that takes its colour from the real aerial photo (projected from above).
export function roofImageryMaterial(base, imgTex, minX, minZ, size) {
  const m = base.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uImg = { value: imgTex };
    sh.uniforms.uMin = { value: new THREE.Vector2(minX, minZ) };
    sh.uniforms.uSize = { value: size };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW; uniform sampler2D uImg; uniform vec2 uMin; uniform float uSize;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    // the roof's real colour from the aerial photo, averaged (a blurred lookup drops tree tops,
    // shadows and cars), with crisp shingle rows from the texture on top
    vec2 iuv = (vRW.xz - uMin) / uSize;
    vec3 im = texture2D(uImg, iuv, 3.0).rgb * 0.7 + texture2D(uImg, iuv).rgb * 0.3;
    float lum = dot(im, vec3(0.3, 0.55, 0.15));
    if (im.g > im.r * 1.08 && im.g > im.b) im = mix(im, vec3(lum * 1.05, lum * 0.98, lum * 0.92), 0.75); // leaves, not roof
    im = mix(vec3(lum), im, 0.85);
    im = clamp(im, vec3(0.07), vec3(0.62));
    float d = clamp(diffuseColor.r / 0.45, 0.55, 1.45);
    diffuseColor.rgb = im * mix(1.0, d, 0.75) * 1.08;
  }`)
      .replace('#include <color_fragment>', '');
    hybridize(sh);
  };
  m.customProgramCacheKey = () => 'roof-img-v3';
  m.userData.tileMat = true;
  return m;
}

export function planBuilding(b, rules, lat) {
  const t = b.tags;
  const type = t.building === 'yes' ? (t.amenity || t.shop ? 'commercial' : 'yes') : t.building || 'yes';
  const ring = b.ring;
  const area = Math.abs(polyArea(ring));
  const rnd = mulberry32(idSeed(b.id, 3));
  const houseLike = HOUSE.has(type) || (type === 'yes' && area < 260 && b.residential);
  const small = SMALL.has(type) || (type === 'yes' && area < 30);
  let levels = num(t['building:levels']);
  let height = num(t.height);
  const est = (!height && !levels) || !!t['nd:tiles'];
  if (!levels) {
    if (small) levels = 1;
    else if (houseLike) levels = rules.wideSuburbs ? (rnd() < 0.45 ? 1 : 2) : 2;
    else if (type === 'apartments' || type === 'flats') levels = 4;
    else if (type === 'office') levels = 6;
    else if (type === 'hotel') levels = 6;
    else if (type === 'hospital') levels = 5;
    else if (type === 'retail' || type === 'supermarket') levels = 1;
    else if (type === 'commercial') levels = 2;
    else if (type === 'industrial' || type === 'warehouse' || type === 'manufacture') levels = 1;
    else if (type === 'school' || type === 'university' || type === 'college') levels = 2;
    else if (type === 'church' || type === 'cathedral' || type === 'chapel') levels = 2;
    else levels = area < 260 ? 2 : area < 900 ? 3 : 2;
  }
  const industrial = type === 'industrial' || type === 'warehouse' || type === 'manufacture' || type === 'hangar';
  let fh = small ? 2.6 : industrial ? 6 : type === 'retail' || type === 'supermarket' ? 4.6 : type === 'church' ? 5 : 3.0;
  if (houseLike) fh = 2.9;
  // roof
  let shape = t['roof:shape'] || '';
  if (!shape) {
    if (houseLike || small || type === 'church' || type === 'chapel') shape = rnd() < (rules.wideSuburbs ? 0.5 : 0.65) ? 'gabled' : 'hipped';
    // low suburban shops and offices often have shingled hip roofs
    else if (rules.wideSuburbs && area < 2500 && (num(t['building:levels']) || 2) <= 3 && !/industrial|warehouse|apartments|school|hospital/.test(type) && rnd() < 0.55) shape = 'hipped';
    else shape = 'flat';
    if (small && area < 18) shape = rnd() < 0.5 ? 'flat' : 'gabled';
  }
  if (/^(gabled|gambrel|saltbox|round|half-hipped)$/.test(shape)) shape = 'gabled';
  else if (/^(hipped|pyramidal|side_hipped|mansard|half_hipped)$/.test(shape)) shape = 'hipped';
  else shape = 'flat';
  let roofH = num(t['roof:height']) || (num(t['roof:levels']) ? num(t['roof:levels']) * 2.4 : 0);
  let wallH;
  if (height) {
    if (shape !== 'flat' && !roofH) roofH = Math.min(height * 0.35, 4);
    wallH = Math.max(2, height - roofH);
  } else wallH = levels * fh + (houseLike ? 0.3 : 0.2);
  const minH = num(t.min_height) || (num(t['building:min_level']) ? num(t['building:min_level']) * fh : 0);
  // style
  let style;
  if (type === 'garage' || type === 'garages' || type === 'carport') style = 6;
  else if (industrial) style = 4;
  else if (type === 'office' && levels >= 5 && rnd() < 0.6) style = 3;
  else if (type === 'retail' || type === 'commercial' || type === 'supermarket' || t.shop || t.office || t.healthcare) style = levels <= 3 && rnd() < 0.45 ? 7 : 5;
  else if (houseLike) style = rules.wideSuburbs ? (levels >= 2 && rnd() < 0.22 ? 7 : rnd() < 0.72 ? 0 : 1) : rnd() < 0.55 ? 2 : 1;
  else style = rnd() < 0.5 ? 1 : 2;
  if (t['building:material'] === 'brick') style = style === 6 ? 6 : 1;
  let wallCol;
  if (style === 7) wallCol = ['#d9c9a3', '#cdbb94', '#e3d6b5', '#c9c2b0', '#e8e2d2', '#bfb59c'][Math.floor(rnd() * 6)];
  else if (style === 0) wallCol = SIDING[Math.floor(rnd() * SIDING.length)];
  else if (style === 1) wallCol = BRICK[Math.floor(rnd() * BRICK.length)];
  else if (style === 2) wallCol = RENDER[Math.floor(rnd() * RENDER.length)];
  else if (style === 3) wallCol = '#8a99a6';
  else if (style === 4) wallCol = ['#c9ccc9', '#b8bdbf', '#d9d7cf', '#9ea9ad'][Math.floor(rnd() * 4)];
  else wallCol = COMM[Math.floor(rnd() * COMM.length)];
  const warm = Math.abs(lat) < 38 && rnd() < 0.5;
  const roofCol = shape === 'flat' ? (rnd() < 0.5 ? '#9a9994' : '#b9b8b2') : warm ? TILE_ROOFS[Math.floor(rnd() * 3)] : ROOFS[Math.floor(rnd() * ROOFS.length)];
  return {
    type, area, houseLike, small, levels, wallH, roofH, shape, minH, style, fh, est,
    wallCol: colorFrom(t['building:colour'], wallCol),
    roofCol: colorFrom(t['roof:colour'], roofCol),
    seed: rnd(),
    chimney: houseLike && shape === 'gabled' && rnd() < 0.35,
  };
}

// Choose the front wall (closest to a road) and decide door/garage/driveway.
export function planFront(b, P, net) {
  const ring = b.ring;
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length];
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (L < 2.2) continue;
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    const ne = net.nearestEdge(mx, mz, 45, (e) => e.kind !== 'service' || P.small);
    if (!ne) continue;
    // must face the road: outward normal points toward it
    const sign = polyArea(ring) > 0 ? 1 : -1;
    const ox = ((c[1] - a[1]) / L) * sign, oz = (-(c[0] - a[0]) / L) * sign;
    const tx = ne.x - mx, tz = ne.z - mz;
    const facing = (tx * ox + tz * oz) / (Math.hypot(tx, tz) || 1);
    const score = ne.d - facing * 6 - Math.min(L, 12) * 0.3;
    if (!best || score < best.score) best = { i, L, score, ne, mx, mz, ox, oz };
  }
  return best;
}

export function buildBuildings(list, net, heightAt, rules, lat, genDriveways) {
  const M = buildingMaterials();
  const ex = { aUvF: 2, aFac: 4, aFac2: 4 };
  const wallsReal = new GeoBuf({ uv: false, color: true, extra: ex });
  const wallsGen = new GeoBuf({ uv: false, color: true, extra: ex });
  const roofR = new GeoBuf({ color: true }), roofGR = new GeoBuf({ color: true });
  const flatR = new GeoBuf({ color: true }), flatGR = new GeoBuf({ color: true });
  const colliders = [];
  for (const b of list) {
    const P = b.plan;
    const ring = b.ring;
    if (ring.length < 3) continue;
    const W = b.generated ? wallsGen : wallsReal;
    const RF = P.shape === 'flat' ? (b.generated ? flatGR : flatR) : b.generated ? roofGR : roofR;
    let gMin = Infinity, gSum = 0;
    for (const p of ring) {
      const h = heightAt(p[0], p[1]);
      gMin = Math.min(gMin, h);
      gSum += h;
    }
    const G = gSum / ring.length;
    const base = G + P.minH;
    const eave = base + P.wallH;
    const front = P.front;
    const ccw = polyArea(ring) > 0;
    const wcol = [P.wallCol.r, P.wallCol.g, P.wallCol.b];
    // roof geometry first: decide gable ends so walls can extend
    let roof = null;
    const mr = minAreaRect(ring);
    const rect = mr && P.area / (mr.hu * mr.hv * 4) > 0.82 && ring.length <= 12;
    if (P.shape !== 'flat' && rect) roof = { kind: P.shape, mr };
    else if (P.shape !== 'flat') {
      // L / T / U footprints: overlapping hip roofs on maximal rectangles (real cross-hipped look)
      const rs = mr && rectCover(ring, mr);
      roof = rs && rs.length >= 2 ? { kind: 'multi', rects: rs } : { kind: 'inset' };
    }
    const pitch = 0.62 + P.seed * 0.18;
    b.top = eave + (P.shape === 'flat' ? 0.05 : Math.min(4.5, (mr ? mr.hv : 4) * pitch));
    b.base = base;
    b.eave = eave;
    // ---- walls ----
    const bottom = Math.min(gMin, base) - 0.8;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 0.05) continue;
      // outward normal: (dz, -dx) points out of a positive-area ring
      let nx = (c[1] - a[1]) / L, nz = -(c[0] - a[0]) / L;
      if (!ccw) { nx = -nx; nz = -nz; }
      const isFront = front && front.i === i;
      const doorU = isFront && P.style !== 6 && !P.small ? (P.garU > 0 ? Math.min(L * 0.3, P.garU - 2.4) : L * 0.5) : -1;
      const garU = isFront ? P.garU || (P.style === 6 ? L * 0.5 : -1) : -1;
      const facA = [P.style, P.seed, P.wallH, doorU > 0.7 ? doorU : -1];
      const fac2 = [garU, P.fh, L, b.generated ? 1 : 0];
      const top = eave + (P.shape === 'flat' && !P.houseLike && P.levels >= 2 ? 0.6 : 0);
      const v0 = W.v(a[0], bottom, a[1], nx, 0, nz, 0, 0, wcol, { aUvF: [0, bottom - base], aFac: facA, aFac2: fac2 });
      const v1 = W.v(c[0], bottom, c[1], nx, 0, nz, 0, 0, wcol, { aUvF: [L, bottom - base], aFac: facA, aFac2: fac2 });
      const v2 = W.v(c[0], top, c[1], nx, 0, nz, 0, 0, wcol, { aUvF: [L, top - base], aFac: facA, aFac2: fac2 });
      const v3 = W.v(a[0], top, a[1], nx, 0, nz, 0, 0, wcol, { aUvF: [0, top - base], aFac: facA, aFac2: fac2 });
      // winding: normal of (v1-v0)x(v3-v0) = (dx,0,dz)x(0,h,0) = (-dz,0,dx)*h
      const dx = c[0] - a[0], dz = c[1] - a[1];
      if (-dz * nx + dx * nz >= 0) { W.tri(v0, v1, v3); W.tri(v1, v2, v3); }
      else { W.tri(v0, v3, v1); W.tri(v1, v3, v2); }
      if (!b.generated || true) colliders.push([a[0], a[1], c[0], c[1]]);
    }
    // inner rings (courtyards) walls
    for (const inner of b.inners || []) {
      const iccw = polyArea(inner) > 0;
      for (let i = 0; i < inner.length; i++) {
        const a = inner[i], c = inner[(i + 1) % inner.length];
        const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.05) continue;
        let nx = (c[1] - a[1]) / L, nz = -(c[0] - a[0]) / L;
        if (iccw) { nx = -nx; nz = -nz; }
        const facA = [P.style, P.seed, P.wallH, -1], fac2 = [-1, P.fh, L, b.generated ? 1 : 0];
        const v0 = W.v(a[0], bottom, a[1], nx, 0, nz, 0, 0, wcol, { aUvF: [0, bottom - base], aFac: facA, aFac2: fac2 });
        const v1 = W.v(c[0], bottom, c[1], nx, 0, nz, 0, 0, wcol, { aUvF: [L, bottom - base], aFac: facA, aFac2: fac2 });
        const v2 = W.v(c[0], eave, c[1], nx, 0, nz, 0, 0, wcol, { aUvF: [L, P.wallH], aFac: facA, aFac2: fac2 });
        const v3 = W.v(a[0], eave, a[1], nx, 0, nz, 0, 0, wcol, { aUvF: [0, P.wallH], aFac: facA, aFac2: fac2 });
        const dx = c[0] - a[0], dz = c[1] - a[1];
        if (-dz * nx + dx * nz >= 0) { W.tri(v0, v1, v3); W.tri(v1, v2, v3); }
        else { W.tri(v0, v3, v1); W.tri(v1, v3, v2); }
      }
    }
    const rcol = [P.roofCol.r, P.roofCol.g, P.roofCol.b];
    let done = false;
    if (roof && roof.kind === 'multi') {
      let all = true;
      for (const r of roof.rects) all = pitchedRoof(RF, W, 'hipped', r, eave, pitch, rcol, wcol, P, base, b.generated) && all;
      done = all && !roof.rects.partial;
    } else if (roof && roof.kind !== 'inset') done = pitchedRoof(RF, W, roof.kind, roof.mr, eave, pitch, rcol, wcol, P, base, b.generated);
    else if (roof && roof.kind === 'inset') done = insetRoof(RF, ring, eave, pitch, rcol);
    if (!done) flatRoof(P.shape === 'flat' ? RF : b.generated ? flatGR : flatR, ring, b.inners || [], eave, rcol);
  }
  const group = new THREE.Group();
  const meshes = [];
  const add = (buf, mat, gen, name) => {
    if (buf.empty) return;
    const m = new THREE.Mesh(buf.build(false), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    m.name = name;
    m.userData.dataCat = gen ? 'gen' : 'real';
    m.matrixAutoUpdate = false;
    group.add(m);
    meshes.push(m);
  };
  add(wallsReal, M.walls, false, 'walls');
  add(wallsGen, M.walls, true, 'walls-gen');
  for (const [buf, gen] of [[roofR, false], [roofGR, true]]) {
    if (!buf.empty) {
      const g = buf.build(false);
      const m = new THREE.Mesh(g, M.roof);
      Object.assign(m, { castShadow: true, receiveShadow: true, name: 'roofs', matrixAutoUpdate: false });
      m.userData.dataCat = gen ? 'gen' : 'real';
      group.add(m);
    }
  }
  for (const [buf, gen] of [[flatR, false], [flatGR, true]]) {
    if (!buf.empty) {
      const m = new THREE.Mesh(buf.build(false), M.flat);
      Object.assign(m, { castShadow: true, receiveShadow: true, name: 'flatroofs', matrixAutoUpdate: false });
      m.userData.dataCat = gen ? 'gen' : 'real';
      group.add(m);
    }
  }
  return { group, colliders };
}

function addTriN(G, a, b, c) {
  // compute face normal and push a flat triangle
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; [b, c] = [c, b]; }
  return [nx, ny, nz, b, c];
}
function roofTri(G, a, b, c, col, ridgeDir) {
  const [nx, ny, nz, bb, cc] = addTriN(G, a, b, c);
  // uv: along ridge and up-slope
  const uvp = (p) => {
    const along = p[0] * ridgeDir[0] + p[2] * ridgeDir[1];
    const across = p[0] * -ridgeDir[1] + p[2] * ridgeDir[0];
    return [along / 2.2, (across * Math.abs(nx * -ridgeDir[1] + nz * ridgeDir[0]) + p[1] * ny) / 2.2 * 1.6];
  };
  const ia = G.v(a[0], a[1], a[2], nx, ny, nz, ...uvp(a), col);
  const ib = G.v(bb[0], bb[1], bb[2], nx, ny, nz, ...uvp(bb), col);
  const ic = G.v(cc[0], cc[1], cc[2], nx, ny, nz, ...uvp(cc), col);
  G.tri(ia, ib, ic);
}
function wallTri(W, a, b, c, col, P, base, gen) {
  // gable triangle (vertical) with facade attributes (no windows above eave)
  const ux = b[0] - a[0], uz = b[2] - a[2];
  const L = Math.hypot(ux, uz) || 1;
  let nx = uz / L, nz = -ux / L;
  const facA = [P.style, P.seed, P.wallH, -1], fac2 = [-1, P.fh, L, gen ? 1 : 0];
  const ex = (p, u) => ({ aUvF: [u, p[1] - base], aFac: facA, aFac2: fac2 });
  const proj = (p) => ((p[0] - a[0]) * ux + (p[2] - a[2]) * uz) / L;
  const i0 = W.v(a[0], a[1], a[2], nx, 0, nz, 0, 0, col, ex(a, 0));
  const i1 = W.v(b[0], b[1], b[2], nx, 0, nz, 0, 0, col, ex(b, L));
  const i2 = W.v(c[0], c[1], c[2], nx, 0, nz, 0, 0, col, ex(c, proj(c)));
  const i3 = W.v(a[0], a[1], a[2], -nx, 0, -nz, 0, 0, col, ex(a, 0));
  const i4 = W.v(b[0], b[1], b[2], -nx, 0, -nz, 0, 0, col, ex(b, L));
  const i5 = W.v(c[0], c[1], c[2], -nx, 0, -nz, 0, 0, col, ex(c, proj(c)));
  // add both windings (we don't know which side is outside cheaply)
  W.tri(i0, i1, i2);
  W.tri(i3, i5, i4);
}

// Cover a right-angled (rectilinear) footprint with its maximal rectangles, in the frame of its
// minimum-area rectangle. Returns minAreaRect-style objects (u = long axis) or null.
export function rectCover(ring, mr) {
  const { ux, uz } = mr;
  const pts = ring.map(([x, z]) => [x * ux + z * uz, -x * uz + z * ux]);
  const n = pts.length;
  if (n < 6 || n > 40) return null;
  // right-angled, allowing short angled bits (chamfered corners, bay windows) up to 15% of the outline
  let per = 0, diag = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const du = Math.abs(b[0] - a[0]), dv = Math.abs(b[1] - a[1]), L = Math.hypot(du, dv);
    per += L;
    if (L > 0.4 && Math.min(du, dv) / L > 0.12) {
      if (L > 4) return null;
      diag += L;
    }
  }
  if (diag > per * 0.15) return null;
  const snap = (arr) => {
    const out = [];
    const xs = [...arr].sort((p, q) => p - q);
    for (const x of xs) if (!out.length || x - out[out.length - 1] > 1.5) out.push(x); // jogs under 1.5 m are ignored
    out[out.length - 1] = xs[xs.length - 1]; // keep the true outer edge
    return out;
  };
  const us = snap(pts.map((p) => p[0])), vs = snap(pts.map((p) => p[1]));
  if (us.length > 9 || vs.length > 9 || us.length < 2 || vs.length < 2) return null;
  const nu = us.length - 1, nv = vs.length - 1;
  const inside = [];
  for (let i = 0; i < nu; i++) {
    inside.push([]);
    for (let j = 0; j < nv; j++) inside[i].push(pointInPoly((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2, pts));
  }
  const full = (i0, i1, j0, j1) => {
    if (i0 < 0 || j0 < 0 || i1 >= nu || j1 >= nv) return false;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (!inside[i][j]) return false;
    return true;
  };
  const rects = [];
  for (let i0 = 0; i0 < nu; i0++) for (let i1 = i0; i1 < nu; i1++) for (let j0 = 0; j0 < nv; j0++) for (let j1 = j0; j1 < nv; j1++) {
    if (!full(i0, i1, j0, j1)) continue;
    if (full(i0 - 1, i1, j0, j1) || full(i0, i1 + 1, j0, j1) || full(i0, i1, j0 - 1, j1) || full(i0, i1, j0, j1 + 1)) continue;
    rects.push([i0, i1, j0, j1]);
  }
  // fewest rectangles that still cover the footprint: greedy, biggest new coverage first
  const cellArea = (i, j) => (us[i + 1] - us[i]) * (vs[j + 1] - vs[j]);
  const covered = new Set();
  const pick = [];
  let left = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) if (inside[i][j]) left += cellArea(i, j);
  const total = left;
  while (left > total * 0.06 && pick.length < 5) {
    let best = null, gain = 0;
    for (const r of rects) {
      let g = 0;
      for (let i = r[0]; i <= r[1]; i++) for (let j = r[2]; j <= r[3]; j++) if (!covered.has(i * 16 + j)) g += cellArea(i, j);
      if (g > gain) { gain = g; best = r; }
    }
    if (!best) break;
    pick.push(best);
    for (let i = best[0]; i <= best[1]; i++) for (let j = best[2]; j <= best[3]; j++) {
      if (!covered.has(i * 16 + j)) { covered.add(i * 16 + j); left -= cellArea(i, j); }
    }
  }
  if (left > total * 0.06 || pick.length < 2) return null;
  const out = [];
  for (const [i0, i1, j0, j1] of pick) {
    const cu = (us[i0] + us[i1 + 1]) / 2, cv = (vs[j0] + vs[j1 + 1]) / 2;
    let hu = (us[i1 + 1] - us[i0]) / 2, hv = (vs[j1 + 1] - vs[j0]) / 2;
    if (Math.min(hu, hv) < 1.4) continue;
    let rux = ux, ruz = uz;
    if (hv > hu) { [hu, hv] = [hv, hu]; rux = -uz; ruz = ux; }
    out.push({ cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, ux: rux, uz: ruz, hu, hv });
  }
  if (out.length < 2) return null;
  out.partial = left > 0.5; // a sliver isn't covered: draw a flat roof underneath too
  return out;
}

function pitchedRoof(RF, W, kind, mr, eave, pitch, col, wcol, P, base, gen) {
  const { cx, cz, ux, uz, hu, hv } = mr;
  if (hv < 1.2 || hv > 16) return false;
  const o = 0.4;
  const rise = Math.min(hv * pitch, 5.5);
  const ridgeY = eave + rise;
  const eaveY = eave - o * pitch;
  const vx = -uz, vz = ux;
  const P3 = (u, v, y) => [cx + ux * u + vx * v, y, cz + uz * u + vz * v];
  const rd = [ux, uz];
  const HU = hu + o, HV = hv + o;
  if (kind === 'gabled' || hu - hv < 0.3 && kind !== 'hipped') {
    const a = P3(-HU, -HV, eaveY), b = P3(HU, -HV, eaveY), c = P3(HU, 0, ridgeY), d = P3(-HU, 0, ridgeY);
    const e = P3(-HU, HV, eaveY), f = P3(HU, HV, eaveY);
    roofTri(RF, a, b, c, col, rd);
    roofTri(RF, a, c, d, col, rd);
    roofTri(RF, e, f, c, col, rd);
    roofTri(RF, e, c, d, col, rd);
    // underside fascia so the roof isn't see-through from below
    // gable end walls at the footprint ends
    for (const s of [-1, 1]) {
      const g0 = P3(s * hu, -hv, eave), g1 = P3(s * hu, hv, eave), g2 = P3(s * hu, 0, eave + rise * (1 - o / HV) + 0.01);
      wallTri(W, g0, g1, g2, wcol, P, base, gen);
    }
    if (P.chimney) {
      const chU = (P.seed - 0.5) * hu * 1.2;
      const c0 = P3(chU, 0, ridgeY + 1.1);
      box(W, c0[0], ridgeY - 1.5, c0[2], 0.35, ridgeY + 1.0, [0.55, 0.32, 0.25], P, base, gen, ux, uz);
    }
    return true;
  }
  // hipped
  const ridgeHalf = Math.max(0, HU - HV);
  const r0 = P3(-ridgeHalf, 0, ridgeY), r1 = P3(ridgeHalf, 0, ridgeY);
  const A = P3(-HU, -HV, eaveY), B = P3(HU, -HV, eaveY), C = P3(HU, HV, eaveY), D = P3(-HU, HV, eaveY);
  roofTri(RF, A, B, r1, col, rd);
  roofTri(RF, A, r1, r0, col, rd);
  roofTri(RF, C, D, r0, col, rd);
  roofTri(RF, C, r0, r1, col, rd);
  roofTri(RF, B, C, r1, col, [vx, vz]);
  roofTri(RF, D, A, r0, col, [vx, vz]);
  return true;
}
function box(W, x, y0, z, r, y1, col, P, base, gen, ux, uz) {
  const vx = -uz, vz = ux;
  const c = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => [x + ux * a + vx * b, z + uz * a + vz * b]);
  const facA = [1, P.seed, -10, -1], fac2 = [-1, 3, 1, gen ? 1 : 0];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const mx = (a[0] + b[0]) / 2 - x, mz = (a[1] + b[1]) / 2 - z;
    const l = Math.hypot(mx, mz);
    const n = [mx / l, 0, mz / l];
    const i0 = W.v(a[0], y0, a[1], ...n, 0, 0, col, { aUvF: [0, y0 - base], aFac: facA, aFac2: fac2 });
    const i1 = W.v(b[0], y0, b[1], ...n, 0, 0, col, { aUvF: [0.7, y0 - base], aFac: facA, aFac2: fac2 });
    const i2 = W.v(b[0], y1, b[1], ...n, 0, 0, col, { aUvF: [0.7, y1 - base], aFac: facA, aFac2: fac2 });
    const i3 = W.v(a[0], y1, a[1], ...n, 0, 0, col, { aUvF: [0, y1 - base], aFac: facA, aFac2: fac2 });
    const dx = b[0] - a[0], dz = b[1] - a[1];
    if (-dz * n[0] + dx * n[2] >= 0) { W.tri(i0, i1, i3); W.tri(i1, i2, i3); }
    else { W.tri(i0, i3, i1); W.tri(i1, i3, i2); }
  }
  const t = c.map((p) => W.v(p[0], y1, p[1], 0, 1, 0, 0, 0, [0.3, 0.3, 0.3], { aUvF: [0, -5], aFac: facA, aFac2: fac2 }));
  W.triUp(t[0], t[1], t[2]);
  W.triUp(t[0], t[2], t[3]);
}

function insetRoof(RF, ring, eave, pitch, col) {
  const A = Math.abs(polyArea(ring));
  let per = 0;
  for (let i = 0; i < ring.length; i++) per += Math.hypot(ring[(i + 1) % ring.length][0] - ring[i][0], ring[(i + 1) % ring.length][1] - ring[i][1]);
  let d = clamp((1.7 * A) / per, 1.0, 5.0);
  for (let attempt = 0; attempt < 3; attempt++, d *= 0.6) {
    const ins = insetPolygon(ring, d);
    const a2 = polyArea(ins);
    if (Math.sign(a2) !== Math.sign(polyArea(ring)) || Math.abs(a2) < A * 0.04 || polySelfIntersects(ins)) continue;
    const topY = eave + d * pitch;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const a = [ring[i][0], eave, ring[i][1]], b = [ring[j][0], eave, ring[j][1]];
      const c = [ins[j][0], topY, ins[j][1]], dd = [ins[i][0], topY, ins[i][1]];
      const dir = [b[0] - a[0], b[2] - a[2]];
      const l = Math.hypot(dir[0], dir[1]) || 1;
      roofTri(RF, a, b, c, col, [dir[0] / l, dir[1] / l]);
      roofTri(RF, a, c, dd, col, [dir[0] / l, dir[1] / l]);
    }
    const contour = ins.map((p) => new THREE.Vector2(p[0], p[1]));
    let tris = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { tris = []; }
    for (const t of tris) roofTri(RF, [ins[t[0]][0], topY, ins[t[0]][1]], [ins[t[1]][0], topY, ins[t[1]][1]], [ins[t[2]][0], topY, ins[t[2]][1]], col, [1, 0]);
    return true;
  }
  return false;
}

function flatRoof(RF, ring, inners, y, col) {
  const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
  const holes = inners.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
  let tris = [];
  try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { tris = []; }
  const all = ring.concat(...inners);
  const base = RF.count;
  for (const p of all) RF.v(p[0], y, p[1], 0, 1, 0, p[0] / 4, p[1] / 4, col);
  for (const t of tris) RF.triUp(base + t[0], base + t[1], base + t[2]);
}

export { polyCentroid, cleanRing };
