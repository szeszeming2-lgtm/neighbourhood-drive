// Photorealistic 3D: Google's photogrammetry mesh (Google Earth style) through the
// 3D Tiles renderer, with the user's own Google Maps API key or Cesium ion token.
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, CesiumIonAuthPlugin, TileCompressionPlugin, TilesFadePlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { lerp } from '../util.js';

const DEG = Math.PI / 180;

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
    if (provider === 'google') tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true, useRecommendedSettings: false }));
    else if (provider === 'ion') tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: key, assetId: '2275207', autoRefreshToken: true, useRecommendedSettings: false }));
    tiles.registerPlugin(new TileCompressionPlugin());
    tiles.registerPlugin(new TilesFadePlugin());
    const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    tiles.errorTarget = quality.prError ?? 8;
    if (tiles.lruCache) {
      if ('maxBytesSize' in tiles.lruCache) tiles.lruCache.maxBytesSize = quality.prBytes ?? 4e8;
      if ('minBytesSize' in tiles.lruCache) tiles.lruCache.minBytesSize = (quality.prBytes ?? 4e8) * 0.6;
    }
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
          m.fog = true;
          this.mats.add(m);
          this.tint(m);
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
    this.raycaster.firstHitOnly = true;
    this.down = new THREE.Vector3(0, -1, 0);
  }
  tint(m) {
    if (!m.userData.baseColor) m.userData.baseColor = m.color ? m.color.clone() : null;
    if (!m.color || !m.userData.baseColor) return;
    const k = lerp(1, 0.16, this.night);
    m.color.copy(m.userData.baseColor).multiplyScalar(k);
    if (this.night > 0.2) m.color.lerp(new THREE.Color(0.05, 0.07, 0.14).multiplyScalar(k), 0.25 * this.night);
  }
  setNight(n) {
    if (Math.abs(n - this.night) < 0.01) return;
    this.night = n;
    for (const m of this.mats) this.tint(m);
  }
  // Ground height of the photo mesh at (x, z) in local metres, or null.
  groundAt(x, z, fromY = 400) {
    this.raycaster.set(new THREE.Vector3(x, fromY, z), this.down);
    this.raycaster.far = fromY + 3000;
    const hits = this.raycaster.intersectObject(this.group, true);
    return hits.length ? hits[0].point.y : null;
  }
  // Keep the photo mesh's ground level with the physics ground under the car.
  align(x, z, ourGround, snap = false) {
    // sample a small grid and take a low value: the road surface, not a tree canopy or a parked car
    const ys = [];
    // first fit casts from high up: the photo mesh can sit far from our terrain (geoid, missing elevation data)
    const from = ourGround + (snap || !this.offsetSet ? 3000 : 300);
    for (const dx of [-5, 0, 5]) for (const dz of [-5, 0, 5]) {
      const y = this.groundAt(x + dx, z + dz, from);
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
