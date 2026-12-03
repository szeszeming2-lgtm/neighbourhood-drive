// Real terrain (smoothed elevation grid), terrain meshes and the land-cover splat map.
import * as THREE from 'three';
import { grassTex, asphaltTex, concreteTex, dirtTex } from './textures.js';
import { segDist, pointInPoly, polyBounds } from '../util.js';

export class HeightField {
  constructor(proj, elev, T) {
    this.proj = proj;
    this.elev = elev;
    this.T = T;
    this.grids = new Map();
    this.h0 = 0;
    this.enabled = !!elev;
  }
  setOrigin() {
    if (!this.enabled) return;
    const v = this.elev.sample(this.proj.lat0, this.proj.lon0);
    this.h0 = Number.isNaN(v) ? 0 : v;
  }
  key(ix, iz) {
    return ix + ',' + iz;
  }
  build(ix, iz) {
    if (!this.enabled) return;
    const T = this.T, step = 2, margin = 26;
    const minX = ix * T - T / 2 - margin, minZ = iz * T - T / 2 - margin;
    const N = Math.ceil((T + 2 * margin) / step) + 1;
    let h = new Float32Array(N * N);
    let sum = 0, cnt = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const [lat, lon] = this.proj.toLatLon(minX + i * step, minZ + j * step);
        const v = this.elev.sample(lat, lon);
        h[j * N + i] = v;
        if (!Number.isNaN(v)) { sum += v; cnt++; }
      }
    const avg = cnt ? sum / cnt : this.h0;
    // keep the seabed just under the water line so coasts slope gently instead of forming cliffs
    for (let k = 0; k < h.length; k++) {
      if (Number.isNaN(h[k])) h[k] = avg;
      else if (h[k] < -1.6) h[k] = -1.6;
    }
    // separable box blur x2 (radius 2 cells = 4 m) ~ gaussian
    const tmp = new Float32Array(N * N);
    const R = 2;
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          let s = 0, c = 0;
          for (let k = -R; k <= R; k++) {
            const ii = i + k;
            if (ii < 0 || ii >= N) continue;
            s += h[j * N + ii];
            c++;
          }
          tmp[j * N + i] = s / c;
        }
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          let s = 0, c = 0;
          for (let k = -R; k <= R; k++) {
            const jj = j + k;
            if (jj < 0 || jj >= N) continue;
            s += tmp[jj * N + i];
            c++;
          }
          h[j * N + i] = s / c;
        }
    }
    for (let k = 0; k < h.length; k++) h[k] -= this.h0;
    this.grids.set(this.key(ix, iz), { minX, minZ, step, N, h });
  }
  covers(x, z) {
    if (!this.enabled) return true;
    const g = this.grids.get(Math.round(x / this.T) + ',' + Math.round(z / this.T));
    return !!g;
  }
  heightAt = (x, z) => {
    if (!this.enabled) return 0;
    const ix = Math.round(x / this.T), iz = Math.round(z / this.T);
    let g = this.grids.get(ix + ',' + iz);
    if (!g) {
      // try neighbours whose margin covers the point
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = this.grids.get(ix + dx + ',' + (iz + dz));
        if (c && x >= c.minX && z >= c.minZ && x <= c.minX + (c.N - 1) * c.step && z <= c.minZ + (c.N - 1) * c.step) {
          g = c;
          break;
        }
      }
      if (!g) {
        const [lat, lon] = this.proj.toLatLon(x, z);
        const v = this.elev.sample(lat, lon);
        return Number.isNaN(v) ? 0 : v - this.h0;
      }
    }
    const fx = (x - g.minX) / g.step, fz = (z - g.minZ) / g.step;
    let i = Math.floor(fx), j = Math.floor(fz);
    i = Math.max(0, Math.min(g.N - 2, i));
    j = Math.max(0, Math.min(g.N - 2, j));
    const ax = Math.max(0, Math.min(1, fx - i)), az = Math.max(0, Math.min(1, fz - j));
    const N = g.N, h = g.h;
    const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], d = h[(j + 1) * N + i + 1];
    return (a * (1 - ax) + b * ax) * (1 - az) + (c * (1 - ax) + d * ax) * az;
  };
}

// ---------- terrain material with splat blending ----------
export const terrainGlobals = {
  uRoadRough: { value: 0.88 },
  uWet: { value: 0 },
  uDry: { value: 0.15 },
  uDataView: { value: 0 },
};
export function makeTerrainMaterial(splatTex, minX, minZ, size, imgTex = null) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  const U = {
    uSplat: { value: splatTex },
    uImg: { value: imgTex || splatTex },
    uImgOn: { value: imgTex ? 1 : 0 },
    uTileMin: { value: new THREE.Vector2(minX, minZ) },
    uTileSize: { value: size },
    uGrass: { value: grassTex() },
    uAsphalt: { value: asphaltTex() },
    uConcrete: { value: concreteTex() },
    uDirt: { value: dirtTex() },
    ...terrainGlobals,
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWPos;
uniform sampler2D uSplat, uGrass, uAsphalt, uConcrete, uDirt, uImg;
uniform vec2 uTileMin; uniform float uTileSize, uRoadRough, uWet, uDry, uDataView, uImgOn;
float gRough;`
      )
      .replace(
        '#include <map_fragment>',
        `{
  vec2 wp = vWPos.xz;
  vec4 sp = texture2D(uSplat, (wp - uTileMin) / uTileSize);
  vec3 g1 = texture2D(uGrass, wp * 0.21).rgb;
  vec3 g2 = texture2D(uGrass, wp * 0.053 + 0.37).rgb;
  float macro = texture2D(uDirt, wp * 0.0035).g;
  float macro2 = texture2D(uGrass, wp * 0.011 + 0.5).g;
  vec3 grass = mix(g1, g2, 0.45) * (0.78 + macro2 * 0.45);
  grass = mix(grass, grass * vec3(1.18, 1.06, 0.62), clamp(uDry + (macro - 0.45) * 0.8, 0.0, 1.0));
  vec3 asph = texture2D(uAsphalt, wp * 0.16).rgb;
  vec3 conc = texture2D(uConcrete, wp * 0.5).rgb;
  vec3 drt = texture2D(uDirt, wp * 0.2).rgb;
  vec3 col = grass;
  col = mix(col, drt, clamp(sp.b, 0.0, 1.0));
  col = mix(col, asph, clamp(sp.r, 0.0, 1.0));
  col = mix(col, conc, clamp(sp.g, 0.0, 1.0));
  float paved = clamp(sp.r + sp.g, 0.0, 1.0);
  if (uImgOn > 0.5) {
    // real aerial photo for colour, procedural texture only for close-up detail
    vec3 im = texture2D(uImg, (wp - uTileMin) / uTileSize).rgb;
    vec3 aG = textureLod(uGrass, vec2(0.5), 12.0).rgb, aA = textureLod(uAsphalt, vec2(0.5), 12.0).rgb;
    vec3 aC = textureLod(uConcrete, vec2(0.5), 12.0).rgb, aD = textureLod(uDirt, vec2(0.5), 12.0).rgb;
    vec3 avg = mix(mix(mix(aG, aD, sp.b), aA, sp.r), aC, sp.g);
    float detail = clamp(dot(col, vec3(0.3, 0.59, 0.11)) / max(dot(avg, vec3(0.3, 0.59, 0.11)), 0.01), 0.55, 1.6);
    float il = dot(im, vec3(0.3, 0.59, 0.11));
    im = max(mix(vec3(il), im, 1.25), 0.0) * mix(1.65, 1.0, smoothstep(0.015, 0.14, il)); // more colour, softer baked shadows
    vec3 photo = im * mix(1.0, detail, 0.45) * 1.06;
    // close to the camera the photo is a blur with baked-in tree shadows: use the sharp procedural
    // ground there, tinted towards the photo's average colour so lawns keep their real hue
    vec3 imB = texture2D(uImg, (wp - uTileMin) / uTileSize, 4.5).rgb;
    float ilB = dot(imB, vec3(0.3, 0.59, 0.11));
    imB = max(mix(vec3(ilB), imB, 1.15), 0.0) * mix(1.5, 1.0, smoothstep(0.02, 0.14, ilB));
    vec3 tint = clamp(imB / max(avg, vec3(0.02)), vec3(0.65), vec3(1.45));
    vec3 nearCol = col * mix(vec3(1.0), tint, 0.6);
    float nearK = 1.0 - smoothstep(35.0, 150.0, distance(vWPos, cameraPosition));
    col = mix(mix(photo, col, 0.18 * (1.0 - paved)), nearCol, nearK);
  }
  col *= mix(1.0, 0.62, uWet * paved);
  if (uDataView > 0.5) col = mix(vec3(0.55), vec3(0.25, 0.45, 0.85), paved);
  diffuseColor.rgb *= col;
  gRough = mix(mix(0.97, 1.0, sp.b), mix(0.85, uRoadRough, sp.r / max(paved, 0.001)), paved);
}`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;');
  };
  m.customProgramCacheKey = () => 'terrain-splat-v3';
  return m;
}

// ---------- land-cover classification ----------
// channel weights [asphalt, concrete, dirt]
export function landcover(t) {
  if (t.amenity === 'parking' || t.parking === 'surface') return [1, 0, 0];
  if (t.landuse === 'garages') return [0.9, 0, 0];
  if (t.highway && t.area === 'yes') return [0, 1, 0];
  if (t.man_made === 'pier') return [0, 1, 0];
  if (t.place === 'square') return [0, 1, 0];
  if (t.landuse === 'commercial' || t.landuse === 'retail') return [0.25, 0.35, 0];
  if (t.landuse === 'industrial' || t.landuse === 'railway') return [0.35, 0.2, 0.25];
  if (t.landuse === 'construction' || t.landuse === 'brownfield' || t.landuse === 'landfill' || t.landuse === 'quarry') return [0, 0, 1];
  if (t.landuse === 'farmyard') return [0, 0.1, 0.7];
  if (t.landuse === 'farmland') return [0, 0, 0.45];
  if (t.landuse === 'forest' || t.natural === 'wood') return [0, 0, 0.55];
  if (t.natural === 'scrub' || t.natural === 'heath') return [0, 0, 0.3];
  if (t.natural === 'sand' || t.natural === 'beach' || t.natural === 'bare_rock' || t.natural === 'scree') return [0, 0.25, 0.85];
  if (t.leisure === 'playground') return [0, 0.1, 0.55];
  if (t.leisure === 'pitch') return t.surface && /asphalt|concrete|paved|tartan/.test(t.surface) ? [0.6, 0.3, 0] : t.sport === 'baseball' ? [0, 0, 0.35] : null;
  if (t.leisure === 'track') return [0.35, 0, 0.5];
  if (t.amenity === 'school' || t.amenity === 'university' || t.amenity === 'college' || t.amenity === 'hospital') return null;
  return null;
}
export function isWater(t) {
  return t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.water;
}

// Paint the splat canvas for a tile.
export function paintSplat(res, minX, minZ, T, areas, lines, extraConcrete) {
  const c = document.createElement('canvas');
  c.width = c.height = res;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, res, res);
  g.globalCompositeOperation = 'lighter';
  const k = res / T;
  const X = (x) => (x - minX) * k, Z = (z) => (z - minZ) * k;
  const col = (w, a = 1) => `rgb(${Math.round(w[0] * 255 * a)},${Math.round(w[1] * 255 * a)},${Math.round(w[2] * 255 * a)})`;
  for (const ar of areas) {
    g.fillStyle = col(ar.w);
    g.beginPath();
    for (const ring of ar.rings) {
      ring.forEach((p, i) => (i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))));
      g.closePath();
    }
    g.fill('evenodd');
  }
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const ln of lines) {
    g.strokeStyle = col(ln.w);
    g.lineWidth = Math.max(1, ln.width * k);
    g.beginPath();
    ln.pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))));
    g.stroke();
  }
  for (const poly of extraConcrete) {
    g.fillStyle = 'rgb(0,235,0)';
    g.beginPath();
    poly.forEach((p, i) => (i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))));
    g.closePath();
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return { tex, canvas: c, ctx: g, res };
}

// Terrain mesh with road beds lowered and verges raised.
export function buildTerrainMesh(minX, minZ, T, step, heightAt, net, waters, material) {
  const n = Math.round(T / step);
  const N = n + 1;
  // rasterise water polygons once (fast lookups for big sea outlines)
  const polys = waters.filter((w) => !w.line);
  let mask = null, MR = 0;
  if (polys.length) {
    MR = 256;
    const c = document.createElement('canvas');
    c.width = c.height = MR;
    const g = c.getContext('2d', { willReadFrequently: true });
    const k = MR / T;
    for (const w of polys) {
      g.beginPath();
      for (const r of [w.ring, ...(w.holes || [])]) r.forEach((p, i) => (i ? g.lineTo((p[0] - minX) * k, (p[1] - minZ) * k) : g.moveTo((p[0] - minX) * k, (p[1] - minZ) * k)));
      g.fillStyle = `rgb(255,${Math.round(polys.indexOf(w) % 256)},0)`;
      g.fill('evenodd');
    }
    mask = g.getImageData(0, 0, MR, MR).data;
  }
  const waterAt = (x, z) => {
    if (!mask) return null;
    const px = Math.min(MR - 1, Math.max(0, Math.floor(((x - minX) / T) * MR))), pz = Math.min(MR - 1, Math.max(0, Math.floor(((z - minZ) / T) * MR)));
    const o = (pz * MR + px) * 4;
    return mask[o] > 127 ? polys[mask[o + 1]] || polys[0] : null;
  };
  const pos = new Float32Array(N * N * 3);
  const idx = [];
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = minX + i * step, z = minZ + j * step;
      let h = heightAt(x, z);
      let adj = 0;
      let lowered = false;
      net.hash.query(x, z, x, z, (it) => {
        if (it.t === 1) {
          if (pointInPoly(x, z, it.poly)) { adj = Math.min(adj, -0.35); lowered = true; }
          return;
        }
        const e = it.e;
        if (e.bridge) return;
        const r = segDist(x, z, it.ax, it.az, it.bx, it.bz);
        if (r.d < e.hw + 1.0) { adj = Math.min(adj, -0.35); lowered = true; }
        else if (!lowered && (e.sw.l || e.sw.r) && r.d < e.hw + e.verge + e.swW + 1.2) adj = Math.max(adj, 0.12);
      });
      for (const w of waters) {
        if (x < w.bb[0] || x > w.bb[2] || z < w.bb[1] || z > w.bb[3]) continue;
        if (w.line) {
          for (let k = 0; k < w.pts.length - 1; k++) {
            const r = segDist(x, z, w.pts[k][0], w.pts[k][1], w.pts[k + 1][0], w.pts[k + 1][1]);
            if (r.d < w.width / 2 + 0.8) { h = Math.min(h, w.levelAt(r.cx, r.cz) - 0.7); break; }
          }
        }
      }
      const wp = waterAt(x, z);
      if (wp) h = Math.min(h, wp.level - (wp.sea ? 2.2 : 0.6));
      const o = (j * N + i) * 3;
      pos[o] = x;
      pos[o + 1] = h + adj;
      pos[o + 2] = z;
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(N * N > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.userData.tile = true;
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export { polyBounds };
