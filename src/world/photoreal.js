// Photorealistic 3D: Google's photogrammetry mesh (Google Earth style) through the
// 3D Tiles renderer, with the user's own Google Maps API key or Cesium ion token.
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, CesiumIonAuthPlugin, TileCompressionPlugin, TilesFadePlugin, GLTFExtensionsPlugin, GeneratedSurfacePlugin, XYZTilesOverlay } from '3d-tiles-renderer/plugins';

// free satellite globe for Earth view when there's no Google key
const ESRI_XYZ = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { lerp } from '../util.js';

const DEG = Math.PI / 180;

// See-through cut: photo-mesh fragments inside a capsule from the camera to the car are dropped, so
// the blobs Google's mesh makes of real parked cars, people and signs never hide your vehicle.
// The capsule is flattened underneath so the road surface is always kept.
const PR_FUNCS = `
float prDecode(vec4 m) {
  return (floor(m.g * 255.0 + 0.5) * 256.0 + floor(m.b * 255.0 + 0.5)) / 65535.0 * 128.0 - 64.0 + uPrMaskBox.w;
}
float prSurf(vec2 uv, float fallback) {
  vec4 m = texture2D(uPrSurf, uv);
  return m.r > 0.5 ? prDecode(m) : fallback;
}
`;
const CUT_GLSL = `
  if (uPrCut > 0.5) {
    vec3 prAB = uPrCar - uPrCam;
    float prT = clamp(dot(vPrW - uPrCam, prAB) / max(dot(prAB, prAB), 1e-4), 0.0, 1.0);
    vec3 prQ = uPrCam + prAB * prT;
    float prR = mix(0.7, 2.6, prT);
    if (length(vPrW - prQ) < prR && vPrW.y > max(uPrGround, prQ.y - prR * 0.5)) discard;
  }
  // Hybrid: near the car, Google's (melted) buildings give way to the game's crisp ones inside the
  // mapped footprints; a dithered 12 m edge that exactly complements the game buildings' own fade
  if (uPrHyb.w > 0.5) {
    float hybD = distance(vPrW.xz, uPrHyb.xy);
    if (hybD < uPrHyb.z) {
      vec2 bUV = vec2(0.5 + (vPrW.x - uPrMaskBox.x) / uPrMaskBox.z, 0.5 - (vPrW.z - uPrMaskBox.y) / uPrMaskBox.z);
      // reach ~2.6 m past the mapped outline: Google's walls often sit a little outside it
      float bD = 2.6 / uPrMaskBox.z, bE = 1.85 / uPrMaskBox.z;
      float bm = texture2D(uPrBMask, bUV).r;
      bm = max(bm, max(texture2D(uPrBMask, bUV + vec2(bD, 0.0)).r, texture2D(uPrBMask, bUV - vec2(bD, 0.0)).r));
      bm = max(bm, max(texture2D(uPrBMask, bUV + vec2(0.0, bD)).r, texture2D(uPrBMask, bUV - vec2(0.0, bD)).r));
      bm = max(bm, max(texture2D(uPrBMask, bUV + vec2(bE, bE)).r, texture2D(uPrBMask, bUV - vec2(bE, bE)).r));
      bm = max(bm, max(texture2D(uPrBMask, bUV + vec2(bE, -bE)).r, texture2D(uPrBMask, bUV - vec2(bE, -bE)).r));
      if (bm > 0.5) {
        float hybE = smoothstep(uPrHyb.z - 12.0, uPrHyb.z, hybD);
        if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= hybE) discard;
      }
    }
  }
  // Clean streets: on the carriageway, drop everything between 0.35 m and 4.5 m above the road
  // (Google's melted parked cars, people, bins). The road surface and anything higher stay.
  if (uPrClean > 0.5) {
    vec2 prUV = vec2(0.5 + (vPrW.x - uPrMaskBox.x) / uPrMaskBox.z, 0.5 - (vPrW.z - uPrMaskBox.y) / uPrMaskBox.z);
    if (prUV.x > 0.0 && prUV.x < 1.0 && prUV.y > 0.0 && prUV.y < 1.0) {
      float prD = 0.9 / uPrMaskBox.z; // reach ~1 m past the mapped kerb line
      vec4 prM = texture2D(uPrMask, prUV);
      if (prM.r < 0.5) prM = texture2D(uPrMask, prUV + vec2(prD, 0.0));
      if (prM.r < 0.5) prM = texture2D(uPrMask, prUV - vec2(prD, 0.0));
      if (prM.r < 0.5) prM = texture2D(uPrMask, prUV + vec2(0.0, prD));
      if (prM.r < 0.5) prM = texture2D(uPrMask, prUV - vec2(0.0, prD));
      if (prM.r > 0.5) {
        float prRoad = prDecode(prM);
        // Google's own road level here: the lowest of the photo surface's centre and its averaged
        // left/right and front/back neighbours 2.5 m away (cars and people are narrower than that;
        // averaging pairs keeps slopes level). Falls back to our mapped road height.
        if (uPrSurfOn > 0.5) {
          float prE = 2.5 / uPrMaskBox.z;
          float c0 = prSurf(prUV, prRoad);
          float ax = 0.5 * (prSurf(prUV + vec2(prE, 0.0), prRoad) + prSurf(prUV - vec2(prE, 0.0), prRoad));
          float az = 0.5 * (prSurf(prUV + vec2(0.0, prE), prRoad) + prSurf(prUV - vec2(0.0, prE), prRoad));
          prRoad = min(c0, min(ax, az));
        }
        float prUp = vPrW.y - prRoad;
        if (prUp > 0.35 && prUp < 4.5) discard;
      }
    }
  }
`;

// Matrix taking ECEF (WGS84) into our local frame: x = east, y = up, z = south; origin on the ellipsoid at lat/lon.
export function ecefToLocal(lat, lon) {
  const p = lat * DEG, l = lon * DEG;
  const a = 6378137, e2 = 0.00669437999014;
  const sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
  const N = a / Math.sqrt(1 - e2 * sp * sp);
  const P = [N * cp * cl, N * cp * sl, N * (1 - e2) * sp];
  const e = [-sl, cl, 0], n = [-sp * cl, -sp * sl, cp], u = [cp * cl, cp * sl, sp];
  const dot = (a1, b1) => a1[0] * b1[0] + a1[1] * b1[1] + a1[2] * b1[2];
  return new THREE.Matrix4().set(
    e[0], e[1], e[2], -dot(e, P),
    u[0], u[1], u[2], -dot(u, P),
    -n[0], -n[1], -n[2], dot(n, P),
    0, 0, 0, 1
  );
}

export class Photoreal {
  // provider: 'google' | 'ion' | 'url'; key: API key / token / tileset URL
  constructor({ provider, key, lat, lon, camera, renderer, quality, onError, onReady }) {
    const url = provider === 'url' ? key : undefined;
    const tiles = new TilesRenderer(url);
    if (provider === 'globe') {
      tiles.registerPlugin(new GeneratedSurfacePlugin({ overlay: new XYZTilesOverlay({ url: ESRI_XYZ, levels: 19 }), applyOverlayTexture: true, useRecommendedSettings: false }));
      tiles.registerPlugin(new TilesFadePlugin());
      tiles.errorTarget = 2;
    } else {
      if (provider === 'google') tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true, useRecommendedSettings: false }));
      else if (provider === 'ion') tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: key, assetId: '2275207', autoRefreshToken: true, useRecommendedSettings: false }));
      tiles.registerPlugin(new TileCompressionPlugin());
      tiles.registerPlugin(new TilesFadePlugin());
      const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
      tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
      tiles.errorTarget = quality.prError ?? 8;
    }
    if (tiles.lruCache) {
      if ('maxBytesSize' in tiles.lruCache) tiles.lruCache.maxBytesSize = quality.prBytes ?? 4e8;
      if ('minBytesSize' in tiles.lruCache) tiles.lruCache.minBytesSize = (quality.prBytes ?? 4e8) * 0.6;
    }
    if (tiles.parseQueue && 'maxJobs' in tiles.parseQueue) tiles.parseQueue.maxJobs = 8; // get new tiles on screen sooner
    this.maxAniso = renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    this.base = ecefToLocal(lat, lon);
    tiles.group.matrixAutoUpdate = false;
    tiles.group.matrix.copy(this.base);
    tiles.group.updateMatrixWorld(true);
    tiles.group.name = 'photoreal';
    this.tiles = tiles;
    this.group = tiles.group;
    this.offset = 0;
    this.offsetSet = false;
    this.pend = null;
    this.pendN = 0;
    this.mats = new Set();
    this.night = 0;
    this.ready = false;
    this.failed = false;
    this.tilesLoaded = 0;
    this.camera = camera;
    this.renderer = renderer;
    tiles.addEventListener('load-model', ({ scene }) => {
      this.tilesLoaded++;
      scene.traverse((o) => {
        if (!o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m.isMeshBasicMaterial) m.toneMapped = false; // unlit photo textures already carry real lighting
          // roads and walls are seen at low angles: anisotropic filtering keeps them sharp instead of smeared
          if (m.map && this.maxAniso > 1) { m.map.anisotropy = Math.min(16, this.maxAniso); m.map.needsUpdate = true; }
          m.fog = true;
          this.mats.add(m);
          this.tint(m);
          this.patch(m);
        }
        o.castShadow = false;
        o.receiveShadow = false;
      });
      if (!this.ready) {
        this.ready = true;
        onReady && onReady();
      }
    });
    tiles.addEventListener('dispose-model', ({ scene }) => {
      scene.traverse((o) => {
        if (!o.material) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) this.mats.delete(m);
      });
    });
    tiles.addEventListener('load-error', (ev) => {
      const msg = String((ev && (ev.error && ev.error.message)) || ev.url || 'load error');
      // only the root failing is fatal (bad key, quota, network)
      if (!this.ready && !this.failed) {
        this.failed = true;
        onError && onError(msg);
      }
    });
    this.raycaster = new THREE.Raycaster();
    this.down = new THREE.Vector3(0, -1, 0);
    this.uni = {
      uPrCam: { value: new THREE.Vector3() },
      uPrCar: { value: new THREE.Vector3() },
      uPrGround: { value: -1e6 },
      uPrCut: { value: 0 },
      uPrMask: { value: null },
      uPrMaskBox: { value: new THREE.Vector4(0, 0, 1, 0) },
      uPrClean: { value: 0 },
      uPrSurf: { value: null },
      uPrSurfOn: { value: 0 },
      uPrGrade: { value: new THREE.Vector3(1.14, 1.07, 1.05) }, // saturation, contrast (gamma), gain
      uPrHyb: { value: new THREE.Vector4(0, 0, 0, 0) },
      uPrBMask: { value: null },
    };
    this.topCache = new Map();
    this.topCacheT = 0;
  }
  // add the see-through cut to a photo material (chained with the fade plugin's own shader hook)
  patch(m) {
    if (m.userData.prCut) return;
    m.userData.prCut = true;
    const prev = m.onBeforeCompile;
    const uni = this.uni;
    m.onBeforeCompile = function (sh, r) {
      if (prev) prev.call(this, sh, r);
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = 'varying vec3 vPrW;\n' + sh.vertexShader.replace(/#include\s*<project_vertex>/, (inc) => inc + '\n  vPrW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vPrW;\nuniform vec3 uPrCam;\nuniform vec3 uPrCar;\nuniform float uPrGround;\nuniform float uPrCut;\n' +
        'uniform sampler2D uPrMask;\nuniform vec4 uPrMaskBox;\nuniform float uPrClean;\nuniform sampler2D uPrSurf;\nuniform float uPrSurfOn;\nuniform vec3 uPrGrade;\nuniform vec4 uPrHyb;\nuniform sampler2D uPrBMask;\n' +
        sh.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, (head) => PR_FUNCS + head + CUT_GLSL)
          // Google's photos are flat and hazy: a touch more colour and contrast
          .replace(/#include\s*<opaque_fragment>/, (inc) => inc + `
  {
    vec3 gc = max(gl_FragColor.rgb, 0.0);
    float gl = dot(gc, vec3(0.2126, 0.7152, 0.0722));
    gc = mix(vec3(gl), gc, uPrGrade.x);
    gl_FragColor.rgb = pow(max(gc, 0.0), vec3(uPrGrade.y)) * uPrGrade.z;
  }`);
    };
    // mark every pixel the photo mesh draws, so our own ground/road only fills the holes
    m.stencilWrite = true;
    m.stencilRef = 1;
    m.stencilFunc = THREE.AlwaysStencilFunc;
    m.stencilZPass = THREE.ReplaceStencilOp;
    m.needsUpdate = true;
  }
  setHybrid(x, z, r, on, bmask) {
    this.uni.uPrHyb.value.set(x, z, r, on && bmask ? 1 : 0);
    this.uni.uPrBMask.value = bmask || null;
  }
  setMask(tex, cx, cz, W, base, on, surf = null) {
    this.uni.uPrMask.value = tex;
    this.uni.uPrMaskBox.value.set(cx, cz, W, base);
    this.uni.uPrClean.value = on && tex ? 1 : 0;
    this.uni.uPrSurf.value = surf;
    this.uni.uPrSurfOn.value = on && surf ? 1 : 0;
  }
  setCut(cam, car, ground, on = true) {
    this.uni.uPrCam.value.copy(cam);
    this.uni.uPrCar.value.copy(car);
    this.uni.uPrGround.value = ground;
    this.uni.uPrCut.value = on ? 1 : 0;
  }
  // Highest photo-mesh surface under (x, z) starting from fromY (roofs, trees), cached briefly. null = no mesh there.
  topAt(x, z, fromY) {
    const now = performance.now();
    if (now - this.topCacheT > 500 || this.topCache.size > 4000) {
      this.topCache.clear();
      this.topCacheT = now;
    }
    const k = Math.round(x) + ',' + Math.round(z) + ',' + Math.round(fromY / 3);
    let v = this.topCache.get(k);
    if (v === undefined) {
      v = this.groundAt(Math.round(x), Math.round(z), fromY);
      this.topCache.set(k, v);
    }
    return v;
  }
  tint(m) {
    if (!m.userData.baseColor) m.userData.baseColor = m.color ? m.color.clone() : null;
    if (!m.color || !m.userData.baseColor) return;
    const k = lerp(1, 0.16, this.night);
    m.color.copy(m.userData.baseColor).multiplyScalar(k);
    // golden hour: the photos were taken around midday, so warm them like low evening sun
    const w = this.warm || 0;
    if (w > 0.01) m.color.multiply(new THREE.Color(lerp(1, 1.08, w), lerp(1, 0.9, w), lerp(1, 0.7, w)));
    // overcast / rain: flatter and a little grey
    const o = this.dull || 0;
    if (o > 0.01) m.color.multiplyScalar(lerp(1, 0.82, o)).lerp(new THREE.Color(0.55, 0.57, 0.6).multiplyScalar(k), 0.12 * o);
    if (this.night > 0.2) m.color.lerp(new THREE.Color(0.05, 0.07, 0.14).multiplyScalar(k), 0.25 * this.night);
  }
  setNight(n, warm = 0, dull = 0) {
    if (Math.abs(n - this.night) < 0.01 && Math.abs(warm - (this.warm || 0)) < 0.01 && Math.abs(dull - (this.dull || 0)) < 0.01) return;
    this.night = n;
    this.warm = warm;
    this.dull = dull;
    for (const m of this.mats) this.tint(m);
  }
  // Height of the photo mesh at (x, z) in local metres, or null. With `near`, the surface closest to that
  // height (so a bridge or sign overhead isn't mistaken for the road); otherwise the first surface hit.
  groundAt(x, z, fromY = 400, near = null) {
    this.raycaster.set(new THREE.Vector3(x, fromY, z), this.down);
    this.raycaster.far = fromY + 3000;
    this.raycaster.firstHitOnly = near === null;
    const hits = this.raycaster.intersectObject(this.group, true);
    if (!hits.length) return null;
    if (near === null) return hits[0].point.y;
    let best = hits[0].point.y;
    for (const h of hits) if (Math.abs(h.point.y - near) < Math.abs(best - near)) best = h.point.y;
    return best;
  }
  // Keep the photo mesh's ground level with the physics ground under the car.
  align(x, z, ourGround, snap = false) {
    // sample a small grid and take a low value: the road surface, not a tree canopy or a parked car
    const ys = [];
    // first fit casts from high up: the photo mesh can sit far from our terrain (geoid, missing elevation data)
    const from = ourGround + (snap || !this.offsetSet ? 3000 : 300);
    const near = snap || !this.offsetSet ? null : ourGround;
    for (const dx of [-5, 0, 5]) for (const dz of [-5, 0, 5]) {
      const y = this.groundAt(x + dx, z + dz, from, near);
      if (y !== null) ys.push(y);
    }
    if (ys.length < 3) return false;
    ys.sort((a, b) => a - b);
    const g = ys[1];
    const target = this.offset + (ourGround - g);
    if (!snap && this.offsetSet && Math.abs(target - this.offset) > 2.5) {
      // A big jump is either a passing obstacle (ignore it) or sharper tiles replacing a rough
      // first version (follow it): accept it once three readings in a row agree.
      if (this.pend !== null && Math.abs(target - this.pend) < 0.8) this.pendN++;
      else {
        this.pend = target;
        this.pendN = 1;
      }
      if (this.pendN < 3) return false;
      snap = true;
    }
    this.pend = null;
    this.pendN = 0;
    this.offset = snap || !this.offsetSet ? target : lerp(this.offset, target, 0.35);
    this.offsetSet = true;
    this.group.matrix.copy(this.base);
    this.group.matrix.elements[13] += this.offset;
    this.group.updateMatrixWorld(true);
    return true;
  }
  update() {
    this.camera.updateMatrixWorld();
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.tiles.update();
  }
  attributions() {
    try {
      const a = this.tiles.getAttributions();
      return a.filter((x) => x.type === 'string').map((x) => x.value).join(' · ');
    } catch (e) {
      return '';
    }
  }
  dispose() {
    this.tiles.dispose();
    this.mats.clear();
  }
}
