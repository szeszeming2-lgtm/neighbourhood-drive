// Game runtime: renderer, world, vehicle, cameras, loop and the API used by the UI.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RoadMask } from '../world/roadmask.js';
import { hybridGlobals, hybridizeMaterial } from '../world/buildings.js';
import { World } from '../world/world.js';
import { Environment, WEATHER, sunTimes } from '../env/environment.js';
import { drawCluster } from '../vehicle/carmodels.js';
import { buildVehicle, makePhysics, ALL_VEHICLES, kindOf } from '../vehicle/others.js';
import { CarAudio } from '../vehicle/audio.js';
import { Traffic } from '../sim/traffic.js';
import { Pedestrians } from '../sim/peds.js';
import { Input } from './input.js';
import { drawMap } from './minimap.js';
import { QUALITY } from './quality.js';
import { setMaxAnisotropy } from '../world/textures.js';
import { terrainGlobals } from '../world/terrain.js';
import { clamp, lerp, wrapAngle } from '../util.js';

export const CAMERAS = ['chase', 'far', 'drone', 'cockpit', 'hood'];
const CAM_LABEL = { chase: 'Chase camera', far: 'Far chase camera', drone: 'Drone camera', cockpit: 'Driver view', hood: 'Bonnet camera' };
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

// A plain-words reason when the photorealistic 3D source refuses to load.
function photorealError(provider, m, shared = false) {
  const raw = String(m || '');
  if (shared) {
    return "Photorealistic 3D didn't load: this website's shared access was refused or has run out for now. " +
      'You can add your own free Cesium ion token under Graphics & world. Showing the normal map.';
  }
  const code = (raw.match(/\b([45]\d\d)\b/) || [])[1];
  const who = provider === 'ion' ? 'Cesium ion' : provider === 'google' ? 'Google' : 'The 3D tiles server';
  const what = provider === 'ion' ? 'token' : 'key';
  let why;
  if (code === '400' || code === '401' || code === '403') {
    why = `${who} refused the ${what} (error ${code}). Check it` +
      (provider === 'google' ? ', and that the Map Tiles API is turned on and the key allows this website.' : provider === 'ion' ? ', and that Google Photorealistic 3D Tiles is added to your Cesium assets.' : '.');
  } else if (code === '404') why = `${who} could not find the 3D tiles (error 404).`;
  else if (code === '429') why = `${who} says the usage limit is reached for now (error 429).`;
  else why = `it could not be downloaded (${raw.slice(0, 80)}).`;
  return `Photorealistic 3D didn't load: ${why} Showing the normal map.`;
}

export class Game {
  constructor(container, opts) {
    this.container = container;
    this.opts = opts; // {quality, vehicle, color, settings}
    this.qKey = opts.quality;
    this.q = { ...QUALITY[opts.quality] };
    this.settings = { traffic: 1, peds: true, units: 'auto', terrain: true, fillHouses: true, season: 'summer', volume: 0.8, ...opts.settings };
    this.paused = true;
    this.started = false;
    this.listeners = new Map();
    this.camMode = 'chase';
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.lookIdle = 0;
    this.dataView = false;
    this.headlightsMode = 'auto';
    this.time = 0;
    this.fpsAcc = 0;
    this.fpsN = 0;
    this.fps = 60;
    this.shake = 0;
    this.hudT = 0;
    this.mapT = 0;
    this.toast = null;
    this.initRenderer();
  }
  on(ev, fn) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev).add(fn);
    return () => this.listeners.get(ev).delete(fn);
  }
  emit(ev, data) {
    const s = this.listeners.get(ev);
    if (s) for (const fn of s) fn(data);
  }

  initRenderer() {
    const canvas = document.createElement('canvas');
    canvas.className = 'game-canvas';
    this.container.appendChild(canvas);
    let renderer;
    try {
      // stencil: photorealistic mode fills only the holes of Google's mesh with our ground;
      // antialias also on bloom qualities, because photo mode draws straight to the screen
      renderer = new THREE.WebGLRenderer({ canvas, antialias: !!this.q.antialias, powerPreference: 'high-performance', stencil: true });
    } catch (e) {
      const err = new Error('Your browser could not start 3D graphics (WebGL). Try another browser or turn on hardware acceleration.');
      err.code = 'webgl';
      throw err;
    }
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.65;
    renderer.shadowMap.enabled = this.q.shadowSize > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    setMaxAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    this.pr = Math.min(window.devicePixelRatio * this.q.pixelRatio, this.q.maxPR);
    renderer.setPixelRatio(this.pr);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.08, 6000);
    this.scene.add(this.camera);
    this.resize = () => {
      const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      if (this.composer) {
        this.composer.setPixelRatio(this.pr);
        this.composer.setSize(w, h);
      }
    };
    this.ro = new ResizeObserver(this.resize);
    this.ro.observe(this.container);
    window.addEventListener('orientationchange', this.resize);
    this.resize();
    this.setupComposer();
    // free-look on the canvas
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.lookYaw = clamp(this.lookYaw - dx * 0.006, -Math.PI, Math.PI);
      this.lookPitch = clamp(this.lookPitch - dy * 0.004, -0.5, 0.6);
      this.lookIdle = 0;
    });
    const end = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.disposed) return;
      this.emit('error', { message: 'The graphics driver reset. Reload the page to keep driving.', code: 'context' });
    });
    this.canvas = canvas;
  }
  setupComposer() {
    if (this.composer) { this.composer.dispose?.(); this.composer = null; }
    if (!this.q.bloom) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x * this.pr, size.y * this.pr, { type: THREE.HalfFloatType, samples: this.q.antialias ? 4 : 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(this.pr);
    this.composer.setSize(size.x, size.y);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.q.ao) {
      // soft contact shadows where things meet: under cars, wall bases, kerbs, tree trunks
      this.ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      this.ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 1.2, scale: 1.0, samples: this.q.ao > 1 ? 16 : 12 });
      this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
      this.ao.blendIntensity = 0.85;
      if (this.q.ao < 2) {
        // High: compute the occlusion at half resolution (about half the cost, nearly the same look)
        const full = GTAOPass.prototype.setSize;
        this.ao.setSize = function (w, h) { full.call(this, Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5))); };
        this.ao.setSize(size.x * this.pr, size.y * this.pr);
      }
      this.composer.addPass(this.ao);
    } else this.ao = null;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.22, 0.45, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  // ---------- loading ----------
  async load(place, onStatus, signal) {
    this.place = place;
    this.world = new World({ place, quality: this.q, settings: this.settings, onStatus: (s) => this.onWorldStatus(s, onStatus) });
    this.scene.add(this.world.group);
    this.env = new Environment(this.renderer, this.scene, this.q, place.lat, place.lon);
    const st = this.settings.startHour ?? 10.5;
    const sun = sunTimes(place.lat, this.env.doy);
    const hour = st === 'morning' ? sun.rise + 1.2 : st === 'golden' ? sun.set - 0.75 : st === 'night' ? Math.min(23.5, sun.set + 3) : st === 'day' ? 11.5 : +st || 10.5;
    this.env.setTime(hour);
    this.env.cycle = this.settings.cycle !== false;
    this.env.setWeather(this.settings.weather || 'clear', true);
    terrainGlobals.uDry.value = this.settings.season === 'autumn' ? 0.45 : 0.15;
    await this.world.loadInitial(signal);
    onStatus({ step: 'car', detail: 'Preparing your car…' });
    this.input = new Input();
    this.input.mode = kindOf(this.opts.vehicle);
    this.audio = new CarAudio();
    this.audio.volume = this.settings.volume;
    this.setVehicle(this.opts.vehicle, this.opts.color, true);
    const sp = this.world.findSpawn(0, 0);
    if (!sp) throw Object.assign(new Error('Could not find a road to start on.'), { code: 'noroads' });
    this.spawn = sp;
    if (this.kind !== 'boat') this.placeCar(sp.x, sp.z, sp.heading);
    this.traffic = new Traffic(this.world, this.scene, Math.round(this.q.traffic * this.settings.traffic));
    this.peds = new Pedestrians(this.world, this.scene, this.settings.peds ? this.q.peds : 0);
    this.setupHeadlights();
    // warm up a few frames so shaders compile before the reveal
    this.camMode = 'chase';
    this.updateCamera(1 / 60, true);
    this.env.update(0.016, this.camera, this.veh.pos);
    this.renderer.compile(this.scene, this.camera);
    this.loopStarted = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    // the frame loop is running now, which drives the 3D tiles download
    if (this.settings.photoreal && this.settings.photoreal !== 'off' && this.opts.prKey) {
      onStatus({ step: 'car', detail: 'Loading photorealistic 3D…' });
      await this.enablePhotoreal(this.settings.photoreal, this.opts.prKey);
      if (this.disposed) return this.world.stats;
    }
    onStatus({ step: 'done', detail: 'Ready' });
    return this.world.stats;
  }
  onWorldStatus(s, onStatus) {
    if (s.toast) this.showToast(s.toast);
    if (s.streaming !== undefined) this.emit('streaming', s.streaming);
    if (s.step) onStatus?.(s);
  }
  showToast(text, ms = 3500) {
    this.toast = { text, until: performance.now() + ms };
    this.emit('toast', text);
  }

  setVehicle(key, color, initial = false) {
    const spec = ALL_VEHICLES[key] || ALL_VEHICLES.sedan;
    const kind = spec.kind || 'car';
    const prev = this.veh;
    const prevO = prev ? prev.origin(new THREE.Vector3()) : null;
    let water = null;
    if (kind === 'boat') {
      const p = prevO || new THREE.Vector3();
      water = this.world.findWaterSpawn(p.x, p.z);
      if (!water) {
        this.showToast('No lake, river or sea near here for the boat — try the helicopter instead.', 4500);
        if (!initial) return false;
        return this.setVehicle('sedan', null, true);
      }
    }
    if (this.car) {
      this.scene.remove(this.car.group);
      if (this.car.foam) this.scene.remove(this.car.foam);
      this.car.paint.dispose();
    }
    this.vKey = key;
    this.kind = kind;
    this.color = color || spec.color;
    this.car = buildVehicle(key, { interior: kind === 'car', color: this.color, leftHand: this.world.rules.leftHand });
    this.car.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(this.car.group);
    if (this.car.foam) this.scene.add(this.car.foam);
    this.veh = makePhysics(key);
    if (this.input) this.input.mode = kind;
    if (water) this.veh.reset(water.x, water.level, water.z, water.heading);
    else if (prevO && !initial) {
      const g = kind === 'heli' ? this.world.groundOrRoof(prevO.x, prevO.z) : this.world.surfaceAt(prevO.x, prevO.z, prevO.y + 2, {}).h;
      let h = prev.heading();
      if (this.kindPrev === 'boat') {
        // leaving the water: put road vehicles back on the nearest street
        const sp = this.world.snapToRoad(prevO.x, prevO.z);
        if (sp && kind !== 'heli') { this.veh.reset(sp.x, this.world.surfaceAt(sp.x, sp.z, 1e6, {}).h, sp.z, sp.heading); }
        else this.veh.reset(prevO.x, g, prevO.z, h);
      } else this.veh.reset(prevO.x, g, prevO.z, h);
    }
    this.kindPrev = kind;
    this.audio?.setSpec(spec);
    if (this.started) this.audio.start(spec);
    // rear-view mirror (cars only)
    if (this.q.mirror && this.car.cockpit) {
      if (!this.mirrorRT) {
        this.mirrorRT = new THREE.WebGLRenderTarget(320, 96);
        this.mirrorCam = new THREE.PerspectiveCamera(32, 320 / 96, 0.3, 600);
      }
      const m = this.car.cockpit.mirror;
      this.mirrorRT.texture.colorSpace = THREE.SRGBColorSpace;
      m.material = new THREE.MeshBasicMaterial({ map: this.mirrorRT.texture, toneMapped: false });
      m.material.map.wrapS = THREE.RepeatWrapping;
      m.material.map.repeat.x = -1;
      m.material.map.offset.x = 1;
    }
    if (this.headL) this.attachHeadlights();
    this.camInit = false;
    this.emit('vehicle', { key, color: this.color, kind });
    return true;
  }
  setColor(color) {
    this.color = color;
    this.car.paint.color.set(color);
    this.emit('vehicle', { key: this.vKey, color });
  }
  placeCar(x, z, heading) {
    if (this.kind === 'boat') {
      const w = this.world.findWaterSpawn(x, z);
      if (w) this.veh.reset(w.x, w.level, w.z, w.heading);
      this.camInit = false;
      return;
    }
    const h = this.kind === 'heli' ? this.world.groundOrRoof(x, z) : this.world.surfaceAt(x, z, 1e6, {}).h;
    this.veh.reset(x, h, z, heading);
    this.camInit = false;
    this.prSnap = true;
  }
  setupHeadlights() {
    this.headL = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.SpotLight(0xfff1d8, 0, 75, 0.48, 0.55, 1.4);
      l.castShadow = false;
      this.scene.add(l, l.target);
      this.headL.push(l);
    }
    this.attachHeadlights();
  }
  attachHeadlights() {
    const s = this.veh.spec;
    this.headLocal = [new THREE.Vector3(s.W * 0.33, s.H * 0.45, s.L / 2), new THREE.Vector3(-s.W * 0.33, s.H * 0.45, s.L / 2)];
  }

  // ---------- control API ----------
  start() {
    this.started = true;
    this.paused = false;
    this.audio.start(this.veh.spec);
    this.emit('paused', false);
  }
  setPaused(p) {
    if (!this.started) return;
    this.paused = p;
    if (p) this.audio.suspend();
    else this.audio.resume();
    this.emit('paused', p);
  }
  cycleCamera() {
    const i = CAMERAS.indexOf(this.camMode);
    this.setCamera(CAMERAS[(i + 1) % CAMERAS.length]);
  }
  setCamera(m) {
    this.camMode = m;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.camInit = false;
    this.showToast(CAM_LABEL[m], 1400);
    this.emit('camera', m);
  }
  setWeather(k) {
    this.env.setWeather(k);
    this.world.wet = WEATHER[k].wet > 0.5;
    this.emit('env', this.envState());
  }
  setTime(h) {
    this.env.setTime(h);
    this.emit('env', this.envState());
  }
  setCycle(on) {
    this.env.cycle = on;
    this.emit('env', this.envState());
  }
  envState() {
    return { hours: this.env.hours, weather: this.env.weatherKey, cycle: this.env.cycle };
  }
  setTrafficDensity(k) {
    this.settings.traffic = k;
    this.traffic.setMax(Math.round(this.q.traffic * k));
  }
  setPeds(on) {
    this.settings.peds = on;
    this.peds.setMax(on ? this.q.peds : 0);
    if (!on) this.peds.clear();
  }
  setVolume(v) {
    this.settings.volume = v;
    this.audio.setVolume(v);
  }
  setQuality(key) {
    const nq = QUALITY[key];
    this.qKey = key;
    // runtime-adjustable parts
    Object.assign(this.q, { pixelRatio: nq.pixelRatio, maxPR: nq.maxPR, minPR: nq.minPR, viewDist: nq.viewDist, fogDensity: nq.fogDensity, traffic: nq.traffic, peds: nq.peds, bloom: nq.bloom, ao: nq.ao || 0, prError: nq.prError, prBytes: nq.prBytes });
    if (this.photo) {
      const T = this.photo.tiles;
      T.errorTarget = nq.prError;
      if (T.lruCache && 'maxBytesSize' in T.lruCache) { T.lruCache.maxBytesSize = nq.prBytes; T.lruCache.minBytesSize = nq.prBytes * 0.6; }
    }
    this.pr = Math.min(window.devicePixelRatio * nq.pixelRatio, nq.maxPR);
    this.renderer.setPixelRatio(this.pr);
    this.renderer.shadowMap.enabled = nq.shadowSize > 0;
    const sun = this.env.sun;
    sun.castShadow = nq.shadowSize > 0;
    if (sun.castShadow) {
      sun.shadow.mapSize.set(nq.shadowSize, nq.shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    this.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)); });
    this.setupComposer();
    this.resize();
    this.traffic.setMax(Math.round(nq.traffic * this.settings.traffic));
    this.peds.setMax(this.settings.peds ? nq.peds : 0);
    this.emit('quality', key);
  }
  resetCar() {
    const o = this.veh.origin(new THREE.Vector3());
    if (this.kind === 'boat' || this.kind === 'heli') {
      this.placeCar(o.x, o.z, this.veh.heading());
      this.showToast(this.kind === 'boat' ? 'Boat moved to open water' : 'Helicopter set down', 1600);
      return;
    }
    const s = this.world.snapToRoad(o.x, o.z);
    if (!s) return;
    // keep roughly the current heading direction along the road
    let h = s.heading;
    if (Math.abs(wrapAngle(h - this.veh.heading())) > Math.PI / 2) h += Math.PI;
    const x = s.x, z = s.z;
    if (Math.abs(wrapAngle(s.heading - h)) > 0.1) {
      // driving the other way: move to the other lane side
      const sp = this.world.snapToRoad(x, z);
      void sp;
    }
    this.placeCar(x, z, h);
    this.showToast('Car reset onto the road', 1600);
  }
  teleport(x, z) {
    const s = this.world.snapToRoad(x, z);
    if (!s) return false;
    this.placeCar(s.x, s.z, s.heading);
    this.traffic.clear();
    this.peds.clear();
    return true;
  }
  toggleHeadlights() {
    const order = ['auto', 'on', 'off'];
    this.headlightsMode = order[(order.indexOf(this.headlightsMode) + 1) % 3];
    this.showToast(`Headlights: ${this.headlightsMode}`, 1400);
  }
  // ---------- Earth view ----------
  async openEarth() {
    if (this.earth || this.earthOpening) return;
    this.earthOpening = true;
    try {
      const { EarthView } = await import('./earthview.js');
      if (this.disposed) return;
      const ev = new EarthView(this);
      this.earth = ev;
      await ev.start();
    } catch (e) {
      console.error(e);
      this.earth = null;
      this.showToast('Earth view could not start: ' + e.message, 5000);
      this.emit('earth', { active: false });
    } finally {
      this.earthOpening = false;
    }
  }
  closeEarth() {
    if (!this.earth) return;
    this.earth.dispose();
    this.earth = null;
    this.camInit = false;
    this.maskT = 0;
    this.prSnap = true;
  }
  // ---------- photorealistic 3D (Google / Cesium ion) ----------
  async enablePhotoreal(provider, key) {
    if (this.photo) return true;
    if (this.dataView) this.setDataView(false);
    let mod;
    try {
      mod = await import('../world/photoreal.js');
    } catch (e) {
      this.showToast('Photorealistic 3D could not start (its 3D library did not download).', 6000);
      return false;
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok, msg) => {
        if (done) return;
        done = true;
        this.prError = ok ? null : msg;
        if (!ok) {
          this.disablePhotoreal();
          if (msg) this.showToast(msg, 8000);
        } else this.emit('photoreal', true);
        resolve(ok);
      };
      let pr;
      try {
        pr = new mod.Photoreal({
          provider, key, lat: this.place.lat, lon: this.place.lon, camera: this.camera, renderer: this.renderer, quality: this.q,
          onError: (m) => finish(false, photorealError(provider, m, this.opts.prShared && key === this.opts.prKey)),
          onReady: () => setTimeout(() => finish(true), 0),
        });
      } catch (e) {
        finish(false, 'Photorealistic 3D could not start: ' + e.message);
        return;
      }
      this.photo = pr;
      this.prSnap = true;
      this.scene.add(pr.group);
      this.world.photoreal = true;
      this.world.photoTop = (x, z, fromY) => (pr.ready ? pr.topAt(x, z, fromY) : null);
      // shown exactly as Google makes it unless the extras are switched on
      this.photoClean = this.settings.prClean === true;
      this.world.photoClean = this.photoClean;
      this.photoHybrid = this.settings.prHybrid === true;
      this.maskT = 0;
      this.applyPhotorealLook(true);
      this.env.fogMul = 0.3;
      setTimeout(() => finish(!!pr.ready, pr.ready ? null : 'Photorealistic 3D took too long to start. Showing the normal map.'), 20000);
    });
  }
  disablePhotoreal() {
    if (!this.photo) return;
    this.scene.remove(this.photo.group);
    this.photo.dispose();
    this.photo = null;
    this.world.photoreal = false;
    this.world.photoTop = null;
    this.world.photoClean = false;
    hybridGlobals.uHyb.value.w = 0;
    this.applyPhotorealLook(false);
    this.env.fogMul = 1;
    this.emit('photoreal', false);
  }
  applyPhotorealLook(on, root = this.world.group) {
    if (!this.shadowCatcher) this.shadowCatcher = new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    // our ground and roads stay as a fill that only shows through holes in the photo mesh (stencil),
    // plus an invisible shadow catcher on top so vehicles still cast shadows on Google's ground
    const FILL = { terrain: 1, roads: 1, dirtroads: 1, sidewalks: 1 };
    const CATCH = { terrain: 1, roads: 1, dirtroads: 1 };
    const list = [];
    root.traverse((o) => {
      if (o === root) return;
      if (o.isGroup && o.name && o.name.startsWith('tile ')) o.userData.prDone = on;
      if ((o.isMesh || o.isInstancedMesh || o.isPoints || o.isLineSegments) && o.name !== 'pr-shadow') list.push(o);
    });
    for (const o of list) {
      if (on) {
        if (o.userData.prState) continue;
        const st = (o.userData.prState = { visible: o.visible, renderOrder: o.renderOrder });
        if (FILL[o.name]) {
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          st.mats = ms;
          if (o.name === 'roads' || o.name === 'dirtroads') {
            // holes in Google's road get a flat, unlit asphalt close to the photo's colour
            if (!this.prRoadFill) {
              this.prRoadFill = new THREE.MeshBasicMaterial({ color: 0x5c5a5d, toneMapped: false });
              this.prDirtFill = new THREE.MeshBasicMaterial({ color: 0x8a7d68, map: null, toneMapped: false });
            }
            st.material = o.material;
            o.material = o.name === 'roads' ? this.prRoadFill : this.prDirtFill;
            ms.length = 0;
            ms.push(o.material);
          }
          for (const m of ms) {
            // remember the original once per material (several meshes can share one)
            if (!m.userData.prStencil) m.userData.prStencil = { stencilWrite: m.stencilWrite, stencilRef: m.stencilRef, stencilFunc: m.stencilFunc, stencilZPass: m.stencilZPass };
            Object.assign(m, { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.KeepStencilOp });
          }
          o.renderOrder = 2;
          if (CATCH[o.name]) {
            const sc = new THREE.Mesh(o.geometry, this.shadowCatcher);
            sc.name = 'pr-shadow';
            sc.matrixAutoUpdate = false;
            sc.matrixWorldNeedsUpdate = true;
            sc.receiveShadow = true;
            sc.renderOrder = 3;
            o.add(sc);
            st.sc = sc;
          }
        } else if ((o.isMesh || o.isInstancedMesh) && o.name !== 'water') {
          // hybrid: the game's own crisp world (buildings, trees, signs, street furniture) near the car,
          // Google's beyond; drawn only inside the radius by their shaders
          st.hyb = true;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) hybridizeMaterial(m);
          if (o.customDepthMaterial) hybridizeMaterial(o.customDepthMaterial);
          // clean streets: tidy 3D parked cars stand in for Google's melted ones
          if (o.name === 'parked-cars') st.parked = true;
          o.visible = st.visible && (!!this.photoHybrid || (st.parked && !!this.photoClean));
        } else o.visible = false;
      } else if (o.userData.prState) {
        const st = o.userData.prState;
        o.visible = st.visible;
        o.renderOrder = st.renderOrder;
        if (st.mats) for (const m of st.mats) if (m.userData.prStencil) { Object.assign(m, m.userData.prStencil); delete m.userData.prStencil; }
        if (st.material) o.material = st.material;
        if (st.sc) o.remove(st.sc);
        delete o.userData.prState;
      }
    }
  }
  setPhotoHybrid(on) {
    this.photoHybrid = !!on;
    if (!this.photo) return;
    this.world.group.traverse((o) => {
      const st = o.userData.prState;
      if (st && st.hyb) o.visible = st.visible && (this.photoHybrid || (st.parked && this.photoClean));
    });
    if (!this.photoHybrid) {
      hybridGlobals.uHyb.value.w = 0;
      this.photo.setHybrid(0, 0, 0, false);
    }
  }
  setPhotoClean(on) {
    this.photoClean = !!on;
    this.world.photoClean = this.photoClean;
    this.maskT = 0;
    if (!this.photo) return;
    this.world.group.traverse((o) => {
      const st = o.userData.prState;
      if (st && st.parked) o.visible = st.visible && (this.photoClean || this.photoHybrid);
    });
    if (!this.photoClean) { this.photo.uni.uPrClean.value = 0; this.photo.uni.uPrSurfOn.value = 0; }
  }
  updatePhotoreal(dt) {
    const pr = this.photo;
    if (!pr) return;
    for (const t of this.world.tiles.values()) if (t.built && t.group && !t.group.userData.prDone) { this.applyPhotorealLook(true, t.group); t.group.userData.prDone = true; }
    pr.update();
    // see-through cut between the camera and the vehicle
    const v = this.veh, o = v.origin(new THREE.Vector3());
    const street = this.world.surfaceAt(o.x, o.z, o.y + 2, {}).h;
    const inside = this.camMode === 'cockpit' || this.camMode === 'hood';
    // clean streets: refresh the top-down road map every few seconds / after moving 120 m
    if (this.photoClean && pr.ready) {
      if (!this.roadMask) this.roadMask = new RoadMask(this.renderer, this.qKey === 'low' || this.qKey === 'medium' ? 512 : 1024);
      const m = this.roadMask;
      this.maskT = (this.maskT || 0) - dt;
      if (this.maskT <= 0 || !m.ready || Math.hypot(o.x - m.cx, o.z - m.cz) > 120) {
        this.maskT = this.world.loading ? 1 : 3;
        m.render(this.world, o.x, o.z, street);
        m.renderSurface(pr.group);
        pr.setMask(m.rt.texture, m.cx, m.cz, m.W, m.base, true, m.srt.texture);
      }
    }
    // hybrid: the game's crisp world within R of the car, Google's beyond. Google looks best from
    // above, so the radius shrinks to nothing as the camera rises (drone, helicopter)
    if (this.photoHybrid) {
      const R0 = this.qKey === 'ultra' ? 95 : this.qKey === 'low' ? 60 : 75;
      const camUp = this.camera.position.y - street;
      const R = this.hybRFixed ?? R0 * (1 - THREE.MathUtils.smoothstep(camUp, 9, 28)); // hybRFixed: test hook
      hybridGlobals.uHyb.value.set(o.x, o.z, R, 1);
      pr.setHybrid(o.x, o.z, R, true);
    }
    if (!this.prCutFrozen) pr.setCut(this.camera.position, o.clone().add(new THREE.Vector3(0, inside ? 0.9 : 0.8, 0)), Math.max(street, o.y - 0.6) + 0.3, this.started || this.loopStarted);
    this.prT = (this.prT || 0) - dt;
    if (this.prT <= 0 && pr.ready) {
      this.prT = 0.3;
      // fit the mesh only where the vehicle is down on the street (not hovering, not parked on a roof)
      const onStreet = this.kind !== 'heli' || ((v.alt || 0) < 2.5 && o.y - street < 0.8);
      if (onStreet || !pr.offsetSet) {
        const g = this.kind === 'boat' ? v.waterY ?? o.y : street;
        if (pr.align(o.x, o.z, g, this.prSnap)) this.prSnap = false;
      }
      pr.setNight((this.env.night || 0) * 0.9, this.env.golden || 0, this.env.overcast || 0);
    }
  }
  setDataView(on) {
    if (on && this.photo) {
      this.showToast('Turn off photorealistic 3D to see the real-vs-generated colours.', 3500);
      return;
    }
    this.dataView = on;
    terrainGlobals.uDataView.value = on ? 1 : 0;
    if (!this.dataMats) {
      this.dataMats = {
        real: new THREE.MeshLambertMaterial({ color: 0x3b82f6 }),
        gen: new THREE.MeshLambertMaterial({ color: 0xf59e0b }),
        mixed: new THREE.MeshLambertMaterial({ color: 0xf59e0b }),
      };
    }
    const apply = (root) => {
      root.traverse((o) => {
        if (!(o.isMesh || o.isInstancedMesh) || o.name === 'terrain') return;
        let cat = o.userData.dataCat;
        if (!cat) {
          let p = o.parent;
          while (p && !cat) { cat = p.userData.dataCat; p = p.parent; }
        }
        if (!cat && (root === this.traffic.group || root === this.peds.group)) cat = 'gen';
        if (!cat) return;
        if (on) {
          if (!o.userData.origMat) o.userData.origMat = o.material;
          o.material = this.dataMats[cat];
        } else if (o.userData.origMat) {
          o.material = o.userData.origMat;
          delete o.userData.origMat;
        }
      });
    };
    apply(this.world.group);
    this.emit('dataview', on);
  }

  // ---------- loop ----------
  frame = (now) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc > 1) {
      this.fps = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
      this.adaptResolution();
    }
    const live = this.started && !this.paused;
    if (live) this.simulate(dt);
    else if (!this.started) this.cinematic(dt);
    if (this.earth && this.earth.active) this.earth.update(dt);
    else {
      this.updateCamera(dt, false);
      if (this.photo) this.updatePhotoreal(dt);
      this.env.update(live || !this.started ? dt : 0, this.camera, this.veh.pos);
      this.updateLights(dt);
    }
    if (this.dataView) this.setDataViewNewTiles();
    this.render();
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.emit('hud', this.hudState());
    }
    this.mapT -= dt;
    if (this.mapT <= 0 && this.minimapCanvas) {
      this.mapT = 1 / 15;
      this.drawMinimap();
    }
  };
  simulate(dt) {
    const inp = this.input.poll(dt);
    for (const a of this.input.take()) {
      if (a === 'camera') this.cycleCamera();
      else if (a === 'pause') this.emit('request-pause');
      else if (a === 'reset') this.resetCar();
      else if (a === 'map') this.emit('request-map');
      else if (a === 'lights') this.toggleHeadlights();
      else if (a === 'data') this.setDataView(!this.dataView);
      else if (a === 'earth') this.emit('request-earth');
    }
    this.time += dt;
    this.world.time = this.time;
    // fixed-step physics
    this.acc = (this.acc || 0) + dt;
    const h = 1 / 120;
    let n = 0;
    const W = this.world;
    const phys = { surfaceAt: W.surfaceAt, heightAt: W.heightAt, collide: (v) => W.collide(v), wet: W.wet, groundOrRoof: (x, z, y) => W.groundOrRoof(x, z, y), waterLevelAt: (x, z) => W.waterLevelAt(x, z) };
    while (this.acc >= h && n < 10) {
      this.veh.step(h, inp, phys);
      this.acc -= h;
      n++;
    }
    if (n === 10) this.acc = 0;
    const v = this.veh;
    if (v.impact > 1.5) {
      this.audio.impact(v.impact);
      this.shake = Math.min(1, v.impact / 8);
      if (navigator.vibrate && v.impact > 4) navigator.vibrate(40);
    }
    v.impact = 0;
    if (v.upsideT > 2.5 && this.kind !== 'heli' && this.kind !== 'boat') {
      this.resetCar();
      v.upsideT = 0;
    }
    // world systems
    const o = v.origin(new THREE.Vector3());
    const ghost = this.kind === 'boat' || (this.kind === 'heli' && (v.alt || 0) > 2.5);
    const player = ghost ? { x: o.x, z: o.z, speed: 0, L: 0.1, W: 0.1, yaw: v.heading(), far: true } : { x: o.x, z: o.z, speed: v.speed, L: v.spec.L, W: v.spec.W, yaw: v.heading() };
    if (ghost) this.world.dynamic = [];
    this.player = player;
    this.traffic.update(dt, player, this.time, this.env.lampOn || 0);
    this.peds.update(dt, player, this.env.night);
    this.streamT = (this.streamT || 0) - dt;
    if (this.streamT <= 0) {
      this.streamT = 0.5;
      W.update(o.x, o.z, this.camera.position.x, this.camera.position.z, this.q.viewDist);
      this.env.placeLampLights(W.lampsNear(this.camera.position.x, this.camera.position.z, this.env.lampLights.length));
    }
    this.sigT = (this.sigT || 0) - dt;
    if (this.sigT <= 0) {
      this.sigT = 0.25;
      W.updateSignals(this.time);
    }
    this.audio.update({
      rpm: v.rpm, throttle: v.throttle, speed: v.speed, slip: v.tyreSlip || 0, interior: this.camMode === 'cockpit',
      horn: inp.horn, rain: this.env.w.rain, paused: false, surface: v.wheels[0] ? v.wheels[0].surf : 1, rotor: v.rotor || 0,
    });
    this.syncCar(dt, inp);
  }
  cinematic(dt) {
    // slow orbit around the car before driving starts; keep streaming nearby areas meanwhile
    this.cineT = (this.cineT || 0) + dt;
    this.syncCar(dt, { steer: 0 });
    this.streamT = (this.streamT || 0) - dt;
    if (this.streamT <= 0) {
      this.streamT = 0.5;
      const o = this.veh.origin(new THREE.Vector3());
      this.world.update(o.x, o.z, this.camera.position.x, this.camera.position.z, this.q.viewDist);
    }
  }
  syncCar(dt, inp) {
    const v = this.veh, c = this.car;
    const o = v.origin(new THREE.Vector3());
    c.group.position.copy(o);
    c.group.quaternion.copy(v.q);
    if (c.lean) c.lean.rotation.z = v.lean || 0;
    if (c.animate) {
      const f = v.forward(new THREE.Vector3());
      c.animate({ rotorSpin: v.rotorSpin || 0, speed: v.speed, onWater: v.onWater, waterY: v.waterY, sternX: o.x - f.x * v.spec.L * 0.5, sternZ: o.z - f.z * v.spec.L * 0.5 }, dt);
    }
    for (let i = 0; i < v.wheels.length; i++) {
      const w = v.wheels[i], vw = c.wheels.find((x) => x.front === w.front && x.side === w.side);
      if (!vw) continue;
      const travel = w.contact ? w.comp - w.sag : -0.08;
      vw.pivot.position.y = vw.baseY + clamp(travel, -0.12, v.spec.susp.travel);
      vw.pivot.rotation.y = w.steer;
      vw.spin.rotation.x = w.spin;
    }
    if (c.cockpit) {
      c.cockpit.wheel.rotation.z = (inp.steer || 0) * 2.4;
      this.clusterT = (this.clusterT || 0) - dt;
      if (this.clusterT <= 0 && this.camMode === 'cockpit') {
        this.clusterT = 1 / 12;
        const imp = this.world.units === 'mph';
        const sp = Math.abs(v.speed) * (imp ? 2.237 : 3.6);
        drawCluster(c.cockpit.cluster, sp, imp ? 'mph' : 'km/h', v.rpm / 1000, v.spec.redline / 1000, this.gearLabel());
      }
    }
    // lights
    const L = c.lights;
    const night = this.env.lampOn || 0;
    const headOn = this.headlightsMode === 'on' || (this.headlightsMode === 'auto' && (night > 0.3 || this.env.w.dark > 0.5));
    this.headOn = headOn;
    L.head.emissiveIntensity = headOn ? 6 : 0.2;
    L.tail.emissiveIntensity = (v.brakeLight ? 5 : 1.4) + (headOn ? 1.2 : 0); // LED running lights stay on
    L.rev.emissiveIntensity = v.reverse && Math.abs(v.speed) < 15 ? 3 : 0;
    L.indL.emissiveIntensity = 0;
    L.indR.emissiveIntensity = 0;
  }
  updateLights() {
    if (!this.headL) return;
    const v = this.veh;
    const o = v.origin(new THREE.Vector3());
    const fwd = v.forward(new THREE.Vector3());
    for (let i = 0; i < 2; i++) {
      const l = this.headL[i];
      const p = this.headLocal[i].clone().applyQuaternion(v.q).add(o);
      l.position.copy(p);
      l.target.position.copy(p).addScaledVector(fwd, 20).add(new THREE.Vector3(0, -1.2, 0));
      l.target.updateMatrixWorld();
      l.intensity = this.headOn ? 55 : 0;
    }
  }
  gearLabel() {
    const v = this.veh;
    if (this.kind === 'heli') return `${Math.max(0, Math.round(v.alt || 0))} m`;
    if (this.kind === 'boat') return v.reverse ? 'R' : 'F';
    if (v.reverse) return 'R';
    if (Math.abs(v.speed) < 0.3 && v.throttle < 0.05) return 'D';
    return 'D' + v.gear;
  }
  updateCamera(dt, snap) {
    const v = this.veh, cam = this.camera, s = v.spec;
    if (!v) return;
    const o = v.origin(new THREE.Vector3());
    const fwd = v.forward(new THREE.Vector3());
    const up = v.up(new THREE.Vector3());
    if (!this.lookIdle) this.lookIdle = 0;
    this.lookIdle += dt;
    if (this.lookIdle > 1.6) {
      this.lookYaw *= 1 - Math.min(1, dt * 3);
      this.lookPitch *= 1 - Math.min(1, dt * 3);
    }
    const speed = Math.abs(v.speed);
    let fov = 62;
    if (this.debugCam) {
      cam.position.copy(this.debugCam.pos);
      cam.lookAt(this.debugCam.target);
      cam.fov = this.debugCam.fov || 60;
      cam.updateProjectionMatrix();
      return;
    }
    if (!this.started) {
      const a = (this.cineT || 0) * 0.12 + v.heading() + Math.PI + 0.7;
      let r = s.L * 1.3 + 2.5;
      const tgt = o.clone().add(new THREE.Vector3(0, s.H * 0.5, 0));
      const bx = o.x + Math.sin(a) * r, bz = o.z + Math.cos(a) * r;
      const blk = this.world.cameraBlock(o.x, o.z, bx, bz);
      if (blk < 1) r *= Math.max(0.35, blk - 0.1);
      cam.position.set(o.x + Math.sin(a) * r, o.y + 3.2, o.z + Math.cos(a) * r);
      const g = this.world.surfaceAt(cam.position.x, cam.position.z, cam.position.y + 5, {}).h;
      cam.position.y = Math.max(cam.position.y, g + 0.8);
      cam.lookAt(tgt);
      cam.fov = 50;
      cam.updateProjectionMatrix();
      this.car.cockpit && (this.car.cockpit.group.visible = true);
      return;
    }
    const inside = this.camMode === 'cockpit' || this.camMode === 'hood';
    if (this.car.cockpit) this.car.cockpit.group.visible = true;
    if (this.camMode === 'cockpit' || this.camMode === 'hood') {
      const eyeL = this.car.cockpit ? this.car.cockpit.eye : this.car.eye || new THREE.Vector3(0, s.H * 0.8, 0);
      const eye = this.camMode === 'cockpit' ? eyeL.clone() : this.kind === 'heli' ? new THREE.Vector3(0, 0.45, 2.6) : new THREE.Vector3(0, s.H * 0.72, s.L * 0.2);
      // head movement from accelerations
      const acc = this.prevVel ? v.vel.clone().sub(this.prevVel).divideScalar(Math.max(dt, 1e-3)) : new THREE.Vector3();
      this.prevVel = v.vel.clone();
      const qi = v.q.clone().invert();
      const al = acc.applyQuaternion(qi);
      this.headOff = this.headOff || new THREE.Vector3();
      this.headOff.lerp(new THREE.Vector3(clamp(al.x * 0.004, -0.04, 0.04), clamp(-al.y * 0.002, -0.03, 0.03), clamp(-al.z * 0.005, -0.05, 0.05)), Math.min(1, dt * 6));
      eye.add(this.headOff);
      cam.position.copy(eye.applyQuaternion(v.q).add(o));
      const q = v.q.clone();
      q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.lookPitch - (this.camMode === 'hood' ? 0.03 : 0.07), Math.PI + this.lookYaw, 0, 'YXZ')));
      cam.quaternion.copy(q);
      fov = this.camMode === 'cockpit' ? 68 : 66;
    } else {
      const far = this.camMode === 'far';
      const drone = this.camMode === 'drone'; // high and behind, looking down like Google Earth
      const big = this.kind === 'heli' ? 1.55 : this.kind === 'bike' ? 0.85 : 1;
      // with Google's 3D the chase camera sits a little higher, above the melted street-level clutter
      const raised = this.photo && !far && !drone ? 1 : 0;
      const dist = drone ? 26 * big : (far ? 10.5 : 6.4 + raised * 2.4) * (0.75 + Math.min(s.L, 12) / 19) * big;
      const height = drone ? 22 * big : ((far ? 3.8 : 2.15 + raised * 2.0) + s.H * 0.35) * (this.kind === 'heli' ? 1.25 : 1);
      // yaw follows car heading with lag
      const hYaw = Math.atan2(fwd.x, fwd.z);
      if (this.camYaw === undefined || !this.camInit || snap) this.camYaw = hYaw;
      this.camYaw += wrapAngle(hYaw - this.camYaw) * Math.min(1, dt * (2.2 + speed * 0.08));
      const yaw = this.camYaw + this.lookYaw;
      const target = o.clone().add(new THREE.Vector3(0, s.H * 0.72 + 0.2, 0));
      let want = target.clone().add(new THREE.Vector3(-Math.sin(yaw) * dist, height - 0.4 + this.lookPitch * 4, -Math.cos(yaw) * dist));
      // keep the camera out of buildings (the drone flies above them)
      const t = drone ? 1 : this.world.cameraBlock(target.x, target.z, want.x, want.z);
      if (t < 1) {
        const k = Math.max(0.15, t - 0.08);
        want = target.clone().lerp(want, k);
        want.y += (1 - k) * 1.2;
      }
      if (!this.camInit || snap) {
        this.camPos = want.clone();
        this.camInit = true;
      }
      const stiff = 1 - Math.exp(-dt * (drone ? 3 : far ? 5 : 7.5));
      this.camPos.lerp(want, stiff);
      const g = this.world.surfaceAt(this.camPos.x, this.camPos.z, this.camPos.y + 3, {}).h;
      if (this.camPos.y < g + 0.6) this.camPos.y = g + 0.6;
      cam.position.copy(this.camPos);
      const look = target.clone().addScaledVector(fwd, drone ? 6 : far ? 3 : 2.2);
      cam.up.set(0, 1, 0);
      cam.lookAt(look);
      fov = drone ? 55 : 60 + clamp(speed * 0.35, 0, 14);
    }
    void up;
    if (this.shake > 0.01) {
      cam.position.x += (Math.random() - 0.5) * this.shake * 0.15;
      cam.position.y += (Math.random() - 0.5) * this.shake * 0.15;
      this.shake *= Math.exp(-dt * 6);
    }
    cam.near = inside ? 0.05 : 0.15;
    if (Math.abs(cam.fov - fov) > 0.05 || cam.near !== this.lastNear) {
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 4);
      this.lastNear = cam.near;
      cam.updateProjectionMatrix();
    }
    const far = this.photo ? 30000 : this.q.viewDist * 1.5 + 2000;
    if (cam.far !== far) {
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  }
  render() {
    const r = this.renderer;
    // rear-view mirror (driver view only)
    if (this.mirrorRT && this.camMode === 'cockpit' && this.started && this.car.cockpit && !this.earth) {
      this.mirrorFrame = ((this.mirrorFrame || 0) + 1) % 3;
      if (this.mirrorFrame === 0) {
        const v = this.veh;
        const o = v.origin(new THREE.Vector3());
        const eye = this.car.cockpit.eye.clone().add(new THREE.Vector3(0, 0.12, 0.3)).applyQuaternion(v.q).add(o);
        this.mirrorCam.position.copy(eye);
        const back = v.forward(new THREE.Vector3()).negate();
        this.mirrorCam.lookAt(eye.clone().add(back).add(new THREE.Vector3(0, -0.04, 0)));
        const vis = this.car.group.visible;
        this.car.group.visible = false;
        r.setRenderTarget(this.mirrorRT);
        r.render(this.scene, this.mirrorCam);
        r.setRenderTarget(null);
        this.car.group.visible = vis;
      }
    }
    // photo mode renders straight to the screen: the bloom chain's output pass would tone-map
    // Google's photos (which already carry real light) and darken them
    if (this.composer && this.q.bloom && !this.photo && !this.earth) {
      this.bloom.strength = 0.18 + (this.env.night || 0) * 0.5;
      this.composer.render();
    } else r.render(this.scene, this.camera);
  }
  adaptResolution() {
    const target = this.q.pixelRatio * window.devicePixelRatio;
    const maxPR = Math.min(target, this.q.maxPR);
    let pr = this.pr;
    if (this.fps < 40 && pr > this.q.minPR) pr = Math.max(this.q.minPR, pr * 0.88);
    else if (this.fps > 57 && pr < maxPR) pr = Math.min(maxPR, pr * 1.06);
    if (Math.abs(pr - this.pr) > 0.01) {
      this.pr = pr;
      this.renderer.setPixelRatio(pr);
      this.resize();
    }
  }
  setDataViewNewTiles() {
    // apply data colours to tiles that streamed in while data view is on
    for (const t of this.world.tiles.values()) {
      if (t.built && t.group && !t.group.userData.dataApplied) {
        t.group.userData.dataApplied = true;
        t.group.traverse((o) => {
          if (!(o.isMesh || o.isInstancedMesh) || o.name === 'terrain' || o.userData.origMat) return;
          let cat = o.userData.dataCat, p = o.parent;
          while (!cat && p) { cat = p.userData.dataCat; p = p.parent; }
          if (!cat) return;
          o.userData.origMat = o.material;
          o.material = this.dataMats[cat];
        });
      }
    }
  }

  // ---------- HUD / map ----------
  hudState() {
    const v = this.veh;
    if (!v) return {};
    const o = v.origin(new THREE.Vector3());
    const imp = this.world.units === 'mph';
    const speed = Math.abs(v.speed) * (imp ? 2.237 : 3.6);
    let st = this.world.streetAt(o.x, o.z);
    if (this.kind === 'boat') st = { name: 'On the water', named: false };
    else if (this.kind === 'heli' && (v.alt || 0) > 3) st = { name: st ? `Above ${st.name}` : 'Flying', named: !!st, speed: null };
    const yaw = v.heading();
    const bearing = ((Math.PI - yaw) * 180) / Math.PI;
    const b = ((bearing % 360) + 360) % 360;
    const [lat, lon] = this.world.proj.toLatLon(o.x, o.z);
    let limit = null;
    if (st && st.speed) limit = Math.round((st.speed * (imp ? 2.237 : 3.6)) / 5) * 5;
    return {
      speed, unit: imp ? 'mph' : 'km/h', gear: this.gearLabel(), rpm: v.rpm / v.spec.redline, street: st ? st.name : 'Off road',
      named: st ? st.named : false, area: this.place.area || '', heading: COMPASS[Math.round(b / 45) % 8], bearing: Math.round(b),
      lat, lon, limit, camera: this.camMode, hours: this.env.hours, weather: this.env.weatherKey, fps: Math.round(this.fps),
      headlights: this.headOn, streaming: !!this.world.loading, dataView: this.dataView, reverse: v.reverse, handbrake: false, kind: this.kind,
      toast: this.toast && performance.now() < this.toast.until ? this.toast.text : null,
      imagery: this.world.stats.imagery > 0,
      photoreal: !!this.photo,
      prAttrib: this.photo ? this.photo.attributions() : '',
    };
  }
  attachMinimap(canvas) {
    this.minimapCanvas = canvas;
  }
  drawMinimap() {
    const c = this.minimapCanvas;
    if (!c || !c.isConnected || !this.player) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = this.player;
    const speed = Math.abs(this.veh.speed);
    const scale = clamp(0.75 - speed * 0.006, 0.42, 0.75) * (w / 170);
    drawMap(ctx, { w, h, world: this.world, cx: p.x, cz: p.z, scale, rot: p.yaw - Math.PI, player: p, traffic: this.traffic, showBuildings: true, showAreas: true, north: true, bg: 'rgba(18,24,32,0.78)' });
  }
  drawFullMap(canvas, view) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMap(ctx, { w, h, world: this.world, cx: view.cx, cz: view.cz, scale: view.scale, rot: 0, player: this.player, traffic: this.traffic, showBuildings: true, showAreas: true, showSignals: true, marker: view.marker, arrow: 11, bg: '#0f151d' });
  }
  loadedBounds() {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const t of this.world.tiles.values()) {
      if (!t.built) continue;
      a = Math.min(a, t.minX);
      b = Math.min(b, t.minZ);
      c = Math.max(c, t.minX + 500);
      d = Math.max(d, t.minZ + 500);
    }
    return [a, b, c, d];
  }
  mapStats() {
    const W = this.world;
    return { ...W.stats, genHouses: W.genHouses, terrainNote: W.terrainNote, coast: W.coast, units: W.units, rules: W.rules, streaming: !!W.loading, source: W.mode, photoreal: !!this.photo, prError: this.prError || null };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener('orientationchange', this.resize);
    this.input?.dispose();
    if (this.audio?.ctx) this.audio.ctx.close();
    if (this.photo) { this.photo.dispose(); this.photo = null; }
    if (this.roadMask) { this.roadMask.dispose(); this.roadMask = null; }
    if (this.earth) { try { this.earth.dispose(); } catch (e) { /* closing anyway */ } this.earth = null; }
    this.world?.dispose();
    this.env?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }
}
