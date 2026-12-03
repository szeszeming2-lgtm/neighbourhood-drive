// Earth view: fly up from your vehicle to the whole planet, move around, tap anywhere to drive there.
// Uses Google's photorealistic 3D globe when that mode is on, otherwise a free satellite-imagery globe.
import * as THREE from 'three';
import { reverseGeocode } from '../geo/geo.js';

const A = 6378137, E2 = 0.00669437999014, DEG = Math.PI / 180;
const MIN_H = 300, MAX_H = 2.2e7;

export function geodeticToEcef(lat, lon, h, out = new THREE.Vector3()) {
  const p = lat * DEG, l = lon * DEG, sp = Math.sin(p), cp = Math.cos(p);
  const N = A / Math.sqrt(1 - E2 * sp * sp);
  return out.set((N + h) * cp * Math.cos(l), (N + h) * cp * Math.sin(l), (N * (1 - E2) + h) * sp);
}
export function ecefToGeodetic(v) {
  const b = A * Math.sqrt(1 - E2), ep2 = (A * A - b * b) / (b * b);
  const p = Math.hypot(v.x, v.y), th = Math.atan2(v.z * A, p * b);
  const lon = Math.atan2(v.y, v.x);
  const lat = Math.atan2(v.z + ep2 * b * Math.sin(th) ** 3, p - E2 * A * Math.cos(th) ** 3);
  const N = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  return [lat / DEG, lon / DEG, p / Math.cos(lat) - N];
}
const wrapLon = (l) => ((((l + 180) % 360) + 360) % 360) - 180;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class EarthView {
  constructor(game) {
    this.g = game;
    this.active = false;
    this.anim = null;
    this.pick = null;
    this.ground = 0;
    this.groundT = 0;
    this.listeners = [];
    this.ray = new THREE.Raycaster();
    this.tmp = new THREE.Vector3();
  }
  get source() {
    return this.ownSrc ? 'globe' : 'google';
  }
  async start() {
    const g = this.g;
    this.src = g.photo;
    this.ownSrc = false;
    if (!this.src) {
      const mod = await import('../world/photoreal.js');
      this.src = new mod.Photoreal({ provider: 'globe', key: '', lat: g.place.lat, lon: g.place.lon, camera: g.camera, renderer: g.renderer, quality: g.q });
      g.scene.add(this.src.group);
      this.ownSrc = true;
    }
    const o = g.veh.origin(new THREE.Vector3());
    const [lat, lon] = g.world.proj.toLatLon(o.x, o.z);
    this.home = { lat, lon };
    this.lat = lat;
    this.lon = lon;
    this.h = 160;
    const cam = g.camera, env = g.env;
    this.saved = {
      fog: g.scene.fog, bg: g.scene.background, world: g.world.group.visible, fov: cam.fov, near: cam.near, far: cam.far, up: cam.up.clone(),
      shadow: g.renderer.shadowMap.autoUpdate, envVis: [env.sky, env.clouds, env.stars, env.moon, env.rain].map((x) => x && x.visible),
      traffic: g.traffic?.group?.visible, peds: g.peds?.group?.visible,
    };
    g.scene.fog = null;
    g.scene.background = new THREE.Color(0x01030a);
    g.world.group.visible = false;
    for (const x of [env.sky, env.clouds, env.stars, env.moon, env.rain]) if (x) x.visible = false;
    if (g.traffic?.group) g.traffic.group.visible = false;
    if (g.peds?.group) g.peds.group.visible = false;
    g.renderer.shadowMap.autoUpdate = false;
    this.src.setNight(0);
    this.src.setCut(cam.position, cam.position, 0, false);
    if (this.src.setHybrid) this.src.setHybrid(0, 0, 0, false, null);
    const { hybridGlobals } = await import('../world/buildings.js');
    hybridGlobals.uHyb.value.w = 0;
    this.marker = this.makeMarker();
    g.scene.add(this.marker);
    this.bind();
    this.active = true;
    this.flyTo(lat, lon, 9.5e6, 3.4);
    this.emit();
  }
  makeMarker() {
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xff3b30, depthTest: false, toneMapped: false });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), mat);
    head.position.y = 2.2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.8, 12).rotateX(Math.PI), mat);
    tip.position.y = 1.0;
    grp.add(head, tip);
    grp.traverse((x) => { x.renderOrder = 999; });
    grp.visible = false;
    return grp;
  }
  // ---- coordinate helpers (scene space follows the 3D tiles group, which carries the height fit) ----
  toScene(lat, lon, h, out = new THREE.Vector3()) {
    return geodeticToEcef(lat, lon, h, out).applyMatrix4(this.src.group.matrixWorld);
  }
  fromScene(p) {
    const inv = this.src.group.matrixWorld.clone().invert();
    return ecefToGeodetic(p.clone().applyMatrix4(inv));
  }
  // ---- camera ----
  flyTo(lat, lon, h, secs = 2.6, done) {
    let dl = wrapLon(lon - this.lon);
    this.anim = { t: 0, T: secs, a: { lat: this.lat, lon: this.lon, h: this.h }, b: { lat, lon: this.lon + dl, h }, done };
    // long trips arc up high in the middle, like a plane
    const dist = Math.hypot(lat - this.lat, dl * Math.cos(lat * DEG));
    this.anim.peak = Math.max(h, this.h, Math.min(MAX_H * 0.6, dist * 111320 * 1.1));
  }
  flyHome(done) {
    this.pick = null;
    this.marker.visible = false;
    this.flyTo(this.home.lat, this.home.lon, 160, 3.0, done);
    this.emit();
  }
  update(dt) {
    const g = this.g, cam = g.camera;
    for (const a of g.input.take()) void a; // swallow driving shortcuts while here
    if (this.anim) {
      const A2 = this.anim;
      A2.t = Math.min(1, A2.t + dt / A2.T);
      const e = ease(A2.t);
      this.lat = A2.a.lat + (A2.b.lat - A2.a.lat) * e;
      this.lon = wrapLon(A2.a.lon + (A2.b.lon - A2.a.lon) * e);
      // altitude: log-interpolate start → peak → end
      const la = Math.log(A2.a.h), lp = Math.log(A2.peak), lb = Math.log(A2.b.h);
      const lh = e < 0.5 ? la + (lp - la) * ease(e * 2) : lp + (lb - lp) * ease((e - 0.5) * 2);
      this.h = Math.exp(lh);
      if (A2.t >= 1) {
        this.anim = null;
        A2.done && A2.done();
      }
    }
    // keyboard
    const k = this.keys;
    if (k.size) {
      const mpp = this.metersPerPixel();
      const sp = 420 * dt * mpp;
      if (k.has('ArrowUp') || k.has('KeyW')) this.pan(0, sp);
      if (k.has('ArrowDown') || k.has('KeyS')) this.pan(0, -sp);
      if (k.has('ArrowLeft') || k.has('KeyA')) this.pan(sp, 0);
      if (k.has('ArrowRight') || k.has('KeyD')) this.pan(-sp, 0);
      if (k.has('Equal') || k.has('NumpadAdd') || k.has('KeyE')) this.zoom(Math.exp(-1.6 * dt));
      if (k.has('Minus') || k.has('NumpadSubtract') || k.has('KeyQ')) this.zoom(Math.exp(1.6 * dt));
    }
    // ground height under the view centre (mountains, Google's real elevation)
    this.groundT -= dt;
    if (this.groundT <= 0) {
      this.groundT = 0.3;
      let gh = 0;
      if (this.h < 80000) {
        const top = this.toScene(this.lat, this.lon, 12000), bot = this.toScene(this.lat, this.lon, -500);
        this.ray.set(top, bot.clone().sub(top).normalize());
        this.ray.far = top.distanceTo(bot);
        this.ray.firstHitOnly = true;
        const hit = this.ray.intersectObject(this.src.group, true)[0];
        if (hit) gh = this.fromScene(hit.point)[2];
      }
      this.groundTarget = gh;
    }
    this.ground += ((this.groundTarget || 0) - this.ground) * Math.min(1, dt * 3);
    // place the camera: straight down when high, tilting towards the horizon as you get close
    const tilt = this.h < 6000 ? (1 - this.h / 6000) * 58 * DEG : 0;
    const p = this.lat * DEG, l = this.lon * DEG;
    const up = new THREE.Vector3(Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p));
    const north = new THREE.Vector3(-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p));
    const tgtE = geodeticToEcef(this.lat, this.lon, this.ground);
    const camE = tgtE.clone().addScaledVector(up, this.h * Math.cos(tilt)).addScaledVector(north, -this.h * Math.sin(tilt));
    const M = this.src.group.matrixWorld;
    const tgt = tgtE.applyMatrix4(M);
    cam.position.copy(camE.applyMatrix4(M));
    const rot = new THREE.Matrix3().setFromMatrix4(M);
    const upS = north.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)).applyMatrix3(rot).normalize();
    cam.up.copy(upS);
    cam.lookAt(tgt);
    cam.fov = 50;
    cam.near = Math.max(0.5, this.h * 0.002);
    cam.far = this.h + 2.6e7;
    cam.updateProjectionMatrix();
    // marker size follows the zoom
    if (this.pick) {
      this.toScene(this.pick.lat, this.pick.lon, this.pick.h || this.ground, this.marker.position);
      this.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up.clone().applyMatrix3(rot).normalize());
      this.marker.scale.setScalar(this.h * 0.012);
      this.marker.visible = true;
    }
    this.src.update();
    this.emitT = (this.emitT || 0) - dt;
    if (this.emitT <= 0) {
      this.emitT = 0.25; // keep the altitude readout fresh
      this.emit();
    }
  }
  metersPerPixel() {
    const el = this.g.renderer.domElement;
    return (2 * this.h * Math.tan((this.g.camera.fov * DEG) / 2)) / Math.max(1, el.clientHeight);
  }
  // move the view by (east, north) metres
  pan(east, north) {
    this.anim = null;
    this.lat = Math.max(-85, Math.min(85, this.lat + north / 111320));
    this.lon = wrapLon(this.lon + east / (111320 * Math.max(0.05, Math.cos(this.lat * DEG))));
    this.emit();
  }
  zoom(k) {
    this.anim = null;
    this.h = Math.max(MIN_H, Math.min(MAX_H, this.h * k));
  }
  // ---- picking ----
  pickScreen(cx, cy) {
    const el = this.g.renderer.domElement, r = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.g.camera);
    this.ray.far = Infinity;
    this.ray.firstHitOnly = true;
    let point = null;
    const hit = this.ray.intersectObject(this.src.group, true)[0];
    if (hit) point = hit.point;
    else {
      // no tile there yet: use a sphere the size of the Earth
      const c = new THREE.Vector3(0, 0, 0).applyMatrix4(this.src.group.matrixWorld);
      const s = new THREE.Sphere(c, 6371000);
      point = this.ray.ray.intersectSphere(s, new THREE.Vector3());
    }
    if (!point) return false;
    const [lat, lon, h] = this.fromScene(point);
    this.pickAt(lat, lon, h);
    return true;
  }
  pickAt(lat, lon, h = null, place = null) {
    const id = (this.pickId = (this.pickId || 0) + 1);
    this.pick = { lat, lon, h: h ?? this.ground, place, loading: !place };
    this.emit();
    if (!place) {
      reverseGeocode(lat, lon).then((p) => {
        if (this.pickId !== id || !this.pick) return;
        this.pick.place = p;
        this.pick.loading = false;
        this.emit();
      }).catch(() => {});
    }
  }
  clearPick() {
    this.pick = null;
    this.marker.visible = false;
    this.emit();
  }
  // go to a searched place: fly there and mark it
  goToPlace(p) {
    this.flyTo(p.lat, p.lon, 1800, 3.2);
    this.pickAt(p.lat, p.lon, null, p);
  }
  emit() {
    this.g.emit('earth', { active: this.active, pick: this.pick ? { ...this.pick } : null, source: this.source, lat: this.lat, lon: this.lon, h: this.h });
  }
  // ---- input ----
  bind() {
    const el = this.g.renderer.domElement;
    this.keys = new Set();
    const ptrs = new Map();
    let down = null, pinch = null;
    const on = (t, type, fn, opt) => { t.addEventListener(type, fn, opt); this.listeners.push([t, type, fn, opt]); };
    on(el, 'pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 };
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
        down = null;
      }
    });
    on(el, 'pointermove', (e) => {
      const prev = ptrs.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) {
        const mpp = this.metersPerPixel();
        this.pan(-dx * mpp, dy * mpp);
        if (down) down.moved += Math.abs(dx) + Math.abs(dy);
      } else if (ptrs.size === 2 && pinch) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 0) this.zoom(pinch / d);
        pinch = d;
      }
    });
    const up = (e) => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (down && ptrs.size === 0 && down.moved < 8 && performance.now() - down.t < 450) this.pickScreen(e.clientX, e.clientY);
      if (ptrs.size === 0) down = null;
    };
    on(el, 'pointerup', up);
    on(el, 'pointercancel', (e) => { ptrs.delete(e.pointerId); down = null; pinch = null; });
    on(el, 'wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(Math.max(-1, Math.min(1, e.deltaY * 0.0016)))); }, { passive: false });
    on(window, 'keydown', (e) => { if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return; this.keys.add(e.code); });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => this.keys.clear());
    this.prevTouchAction = el.style.touchAction;
    el.style.touchAction = 'none';
  }
  dispose() {
    const g = this.g, cam = g.camera, s = this.saved;
    for (const [t, type, fn, opt] of this.listeners) t.removeEventListener(type, fn, opt);
    this.listeners = [];
    g.renderer.domElement.style.touchAction = this.prevTouchAction || '';
    if (this.marker) g.scene.remove(this.marker);
    if (this.ownSrc && this.src) {
      g.scene.remove(this.src.group);
      this.src.dispose();
    }
    if (s) {
      g.scene.fog = s.fog;
      g.scene.background = s.bg;
      g.world.group.visible = s.world;
      const env = g.env;
      [env.sky, env.clouds, env.stars, env.moon, env.rain].forEach((x, i) => { if (x) x.visible = s.envVis[i]; });
      if (g.traffic?.group) g.traffic.group.visible = s.traffic ?? true;
      if (g.peds?.group) g.peds.group.visible = s.peds ?? true;
      g.renderer.shadowMap.autoUpdate = s.shadow;
      cam.fov = s.fov;
      cam.near = s.near;
      cam.far = s.far;
      cam.up.copy(s.up);
      cam.updateProjectionMatrix();
    }
    this.active = false;
    g.emit('earth', { active: false });
  }
}
