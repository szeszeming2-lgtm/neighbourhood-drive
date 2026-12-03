// Sky, real sun position, clouds, stars, moon, fog, weather, rain, night lighting, reflections.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, smoothstep, lerp } from '../util.js';
import { terrainGlobals } from '../world/terrain.js';
import { facadeGlobals } from '../world/buildings.js';
import { roadMaterials } from '../world/roadmesh.js';
import { lampMaterial } from '../world/props.js';
import { glowTex } from '../world/textures.js';

const DEG = Math.PI / 180;

export const WEATHER = {
  clear: { label: 'Clear', turb: 1.7, ray: 1.7, mie: 0.0032, cover: 0.3, sun: 1, fog: 0.65, wet: 0, rain: 0, dark: 0 },
  cloudy: { label: 'Cloudy', turb: 9, ray: 2.2, mie: 0.012, cover: 0.68, sun: 0.38, fog: 1.4, wet: 0, rain: 0, dark: 0.25 },
  rain: { label: 'Rain', turb: 16, ray: 3, mie: 0.02, cover: 0.97, sun: 0.16, fog: 2.6, wet: 1, rain: 1, dark: 0.55 },
  fog: { label: 'Fog', turb: 14, ray: 2.6, mie: 0.03, cover: 0.85, sun: 0.3, fog: 8, wet: 0.35, rain: 0, dark: 0.35 },
};

// Solar position (elevation/azimuth) for latitude, day-of-year and local solar time.
export function sunPosition(lat, doy, hours) {
  const decl = 23.44 * DEG * Math.sin(((2 * Math.PI) / 365) * (284 + doy));
  const H = (hours - 12) * 15 * DEG;
  const phi = lat * DEG;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(clamp(sinEl, -1, 1));
  let cosAz = (Math.sin(decl) - Math.sin(el) * Math.sin(phi)) / (Math.cos(el) * Math.cos(phi) || 1e-6);
  let az = Math.acos(clamp(cosAz, -1, 1));
  if (H > 0) az = 2 * Math.PI - az;
  return { el, az };
}
// local solar hour of sunrise/sunset (fallback to 6/18 in polar day/night)
export function sunTimes(lat, doy) {
  const decl = 23.44 * DEG * Math.sin(((2 * Math.PI) / 365) * (284 + doy));
  const c = -Math.tan(lat * DEG) * Math.tan(decl);
  if (c >= 1 || c <= -1) return { rise: 6, set: 18 };
  const h0 = Math.acos(c) / DEG / 15;
  return { rise: 12 - h0, set: 12 + h0 };
}
// direction pointing toward the body (x east, y up, z south)
function dirFrom(el, az, out) {
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

export class Environment {
  constructor(renderer, scene, quality, lat, lon) {
    this.renderer = renderer;
    this.scene = scene;
    this.q = quality;
    this.lat = lat;
    this.lon = lon;
    const now = new Date();
    const start = new Date(now.getFullYear(), 0, 0);
    this.doy = Math.floor((now - start) / 86400000);
    this.hours = 10.5;
    this.cycle = true;
    this.cycleSpeed = 1 / 120; // game hours per real second (1 h per 2 min)
    this.weatherKey = 'clear';
    this.w = { ...WEATHER.clear };
    this.wTarget = WEATHER.clear;
    this.night = 0;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    // sky
    this.sky = new Sky();
    this.sky.scale.setScalar(30000);
    scene.add(this.sky);
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(1000);
    this.envScene.add(this.envSky);
    // deeper, more saturated blue than the stock Preetham output
    for (const sk of [this.sky, this.envSky]) {
      sk.material.fragmentShader = sk.material.fragmentShader.replace(
        'gl_FragColor = vec4( retColor, 1.0 );',
        'float lum = dot(retColor, vec3(0.299, 0.587, 0.114)); retColor = max(mix(vec3(lum), retColor, 1.55) * 0.82, 0.0); gl_FragColor = vec4( retColor, 1.0 );'
      );
      sk.material.needsUpdate = true;
    }
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envTimer = 0;
    this.lastEnvSun = new THREE.Vector3(0, -1, 0);
    // lights
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = quality.shadowSize > 0;
    if (this.sun.castShadow) {
      const S = quality.shadowSize;
      this.sun.shadow.mapSize.set(S, S);
      const ext = quality.shadowExtent || 70;
      Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 600 });
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.04;
      this.shadowExt = ext;
    }
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xcfe0ff, 0x4d4436, 0.4);
    scene.add(this.hemi);
    // fog
    this.fog = new THREE.FogExp2(0xc9d6e2, quality.fogDensity);
    scene.fog = this.fog;
    // clouds
    this.clouds = this.makeClouds();
    scene.add(this.clouds);
    // stars + moon
    this.stars = this.makeStars();
    scene.add(this.stars);
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: 0xdfe8ff, transparent: true, depthWrite: false, fog: false }));
    this.moon.scale.setScalar(900);
    scene.add(this.moon);
    // rain
    this.rain = this.makeRain(quality.rainDrops);
    scene.add(this.rain);
    // street lamp lights
    this.lampLights = [];
    for (let i = 0; i < quality.lampLights; i++) {
      const l = new THREE.PointLight(0xffc98a, 0, 32, 1.8);
      l.castShadow = false;
      scene.add(l);
      this.lampLights.push(l);
    }
    this.lampTimer = 0;
    this.setWeather('clear', true);
  }
  makeClouds() {
    const g = new THREE.PlaneGeometry(26000, 26000, 1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTime: { value: 0 }, uCover: { value: 0.3 }, uSunDir: { value: new THREE.Vector3() }, uDay: { value: 1 }, uDark: { value: 0 },
        uSunCol: { value: new THREE.Color(1, 1, 1) }, uCam: { value: new THREE.Vector3() },
      },
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        varying vec3 vW; uniform float uTime, uCover, uDay, uDark; uniform vec3 uSunDir, uSunCol, uCam;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++){ s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
        void main(){
          vec2 p = vW.xz * 0.00042 + vec2(uTime * 0.004, uTime * 0.0016);
          float d = fbm(p);
          float d2 = fbm(p * 2.3 + 3.0);
          float c = smoothstep(1.0 - uCover - 0.15, 1.0 - uCover + 0.35, d * 0.75 + d2 * 0.35);
          float dist = length(vW.xz - uCam.xz);
          vec3 vd = normalize(vW - uCam);
          float fade = (1.0 - smoothstep(4000.0, 11000.0, dist)) * smoothstep(0.03, 0.22, vd.y);
          float shade = clamp(0.55 + (d2 - 0.5) * 1.2, 0.0, 1.0);
          vec3 lit = mix(vec3(0.62, 0.66, 0.72), vec3(1.0), shade) * mix(vec3(1.0), uSunCol, 0.45);
          vec3 col = mix(lit * (1.0 - uDark * 0.6), vec3(0.05, 0.06, 0.08), 1.0 - uDay);
          gl_FragColor = vec4(col, c * fade * 0.95);
        }`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.y = 1400;
    mesh.renderOrder = -1;
    mesh.frustumCulled = false;
    return mesh;
  }
  makeStars() {
    const n = 1800, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random(), v = Math.random() * 0.9 + 0.1;
      const th = u * Math.PI * 2, ph = Math.acos(v);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * 9000;
      pos[i * 3 + 1] = Math.cos(ph) * 9000;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 9000;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    return p;
  }
  makeRain(n) {
    const pos = new Float32Array(n * 6);
    this.rainSeeds = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      this.rainSeeds[i * 3] = (Math.random() - 0.5) * 70;
      this.rainSeeds[i * 3 + 1] = Math.random() * 30;
      this.rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 70;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.LineBasicMaterial({ color: 0xb8c4d0, transparent: true, opacity: 0.38, fog: true, depthWrite: false });
    const l = new THREE.LineSegments(g, m);
    l.frustumCulled = false;
    l.visible = false;
    this.rainN = n;
    return l;
  }
  setWeather(key, instant = false) {
    this.weatherKey = key;
    this.wTarget = WEATHER[key] || WEATHER.clear;
    if (instant) this.w = { ...this.wTarget };
    this.envTimer = 0;
  }
  setTime(h) {
    this.hours = ((h % 24) + 24) % 24;
    this.envTimer = 0;
  }
  update(dt, camera, focus) {
    if (this.cycle) this.hours = (this.hours + dt * this.cycleSpeed) % 24;
    // ease weather
    const k = Math.min(1, dt * 0.4);
    for (const key of ['turb', 'ray', 'mie', 'cover', 'sun', 'fog', 'wet', 'rain', 'dark']) this.w[key] = lerp(this.w[key], this.wTarget[key], k);
    const W = this.w;
    const { el, az } = sunPosition(this.lat, this.doy, this.hours);
    dirFrom(el, az, this.sunDir);
    const sinEl = Math.sin(el);
    const day = smoothstep(-0.1, 0.12, sinEl);
    this.day = day;
    this.night = 1 - smoothstep(-0.12, 0.04, sinEl);
    const golden = smoothstep(0.45, 0.04, sinEl) * day;
    this.golden = golden;
    this.overcast = Math.min(1, W.dark || 0);
    // sky uniforms
    for (const s of [this.sky, this.envSky]) {
      const u = s.material.uniforms;
      u.turbidity.value = W.turb;
      u.rayleigh.value = W.ray * (1 - this.night * 0.5);
      u.mieCoefficient.value = W.mie;
      u.mieDirectionalG.value = 0.82;
      u.sunPosition.value.copy(this.sunDir).multiplyScalar(1000);
    }
    this.sky.position.copy(camera.position);
    // sun / moon light
    const moonDir = new THREE.Vector3(-this.sunDir.x, Math.abs(this.sunDir.y) * 0.8 + 0.25, -this.sunDir.z).normalize();
    const lightDir = day > 0.02 ? this.sunDir : moonDir;
    const sunCol = new THREE.Color().setRGB(1, lerp(0.95, 0.66, golden), lerp(0.88, 0.4, golden));
    if (day > 0.02) {
      this.sun.color.copy(sunCol);
      this.sun.intensity = 5.4 * day * W.sun;
    } else {
      this.sun.color.setRGB(0.6, 0.7, 1);
      this.sun.intensity = 0.22 * this.night * (1 - W.cover * 0.7);
    }
    const ext = this.shadowExt || 70;
    const tgt = focus.clone();
    // snap to shadow texels to avoid shimmering
    if (this.sun.castShadow) {
      const texel = (ext * 2) / this.sun.shadow.mapSize.x;
      tgt.x = Math.round(tgt.x / texel) * texel;
      tgt.z = Math.round(tgt.z / texel) * texel;
    }
    this.sun.target.position.copy(tgt);
    this.sun.position.copy(tgt).addScaledVector(lightDir, 300);
    this.sun.target.updateMatrixWorld();
    // ambient
    const skyCol = new THREE.Color().setRGB(lerp(0.05, 0.62, day), lerp(0.07, 0.72, day), lerp(0.12, 0.9, day));
    skyCol.lerp(new THREE.Color(0.55, 0.58, 0.62), W.dark * day);
    this.hemi.color.copy(skyCol);
    this.hemi.groundColor.setRGB(lerp(0.03, 0.32, day), lerp(0.03, 0.28, day), lerp(0.04, 0.22, day));
    this.hemi.intensity = lerp(0.35, 0.42, day) + W.dark * 0.75 * day;
    this.scene.environmentIntensity = lerp(0.12, 0.78, day) * (1 - W.dark * 0.15);
    // fog colour
    const fogDay = new THREE.Color(0.74, 0.81, 0.88).lerp(new THREE.Color(0.9, 0.72, 0.56), golden * 0.7).lerp(new THREE.Color(0.6, 0.63, 0.66), Math.min(1, W.dark * 1.3));
    const fogCol = new THREE.Color(0.03, 0.04, 0.07).lerp(fogDay, day);
    this.fog.color.copy(fogCol);
    this.fog.density = this.q.fogDensity * W.fog * (1 + this.night * 0.6) * (this.fogMul ?? 1);
    // exposure
    this.renderer.toneMappingExposure = lerp(1.05, 0.44, day) * (1 + W.dark * 0.45 * day);
    // clouds
    const cu = this.clouds.material.uniforms;
    cu.uTime.value += dt;
    cu.uCover.value = W.cover;
    cu.uDay.value = day;
    cu.uDark.value = W.dark;
    cu.uSunCol.value.copy(sunCol);
    cu.uCam.value.copy(camera.position);
    this.clouds.position.x = camera.position.x;
    this.clouds.position.z = camera.position.z;
    this.clouds.position.y = camera.position.y + 1400;
    // stars + moon
    this.stars.position.copy(camera.position);
    this.stars.material.opacity = this.night * (1 - W.cover) * 0.9;
    this.moon.position.copy(camera.position).addScaledVector(moonDir, 8000);
    this.moon.material.opacity = this.night * (1 - W.cover * 0.8);
    // night-time emissives
    facadeGlobals.uNight.value = smoothstep(0.15, 0.85, this.night + W.dark * 0.15);
    const lampOn = smoothstep(0.25, 0.7, this.night + W.dark * 0.35);
    this.lampOn = lampOn;
    lampMaterial().emissiveIntensity = lampOn * 6;
    // wet roads
    const R = roadMaterials();
    R.asphalt.roughness = lerp(0.9, 0.3, W.wet);
    R.asphalt.color.setScalar(lerp(1, 0.58, W.wet));
    R.concrete.roughness = lerp(0.86, 0.45, W.wet);
    R.concrete.color.setScalar(lerp(1, 0.72, W.wet));
    terrainGlobals.uWet.value = W.wet;
    terrainGlobals.uRoadRough.value = lerp(0.88, 0.3, W.wet);
    // rain particles
    this.rain.visible = W.rain > 0.05 && this.q.rainDrops > 0;
    if (this.rain.visible) this.updateRain(dt, camera.position, W.rain);
    // env map refresh
    this.envTimer -= dt;
    if (this.envTimer <= 0 && (this.lastEnvSun.angleTo(this.sunDir) > 0.01 || this.envDirty !== this.weatherKey + Math.round(W.turb))) {
      this.envTimer = 1.5;
      this.lastEnvSun.copy(this.sunDir);
      this.envDirty = this.weatherKey + Math.round(W.turb);
      const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 2000);
      if (this.envRT) this.envRT.dispose();
      this.envRT = rt;
      this.scene.environment = rt.texture;
    }
    // sun disc hidden at night in main sky handled by shader; nothing else
  }
  updateRain(dt, cam, amount) {
    const pos = this.rain.geometry.attributes.position.array;
    const S = this.rainSeeds;
    const fall = 16 * dt;
    const n = Math.floor(this.rainN * clamp(amount, 0, 1));
    for (let i = 0; i < this.rainN; i++) {
      let y = S[i * 3 + 1] - fall;
      if (y < -4) y += 30;
      S[i * 3 + 1] = y;
      const x = cam.x + S[i * 3], z = cam.z + S[i * 3 + 2];
      const yy = cam.y + y - 8;
      const o = i * 6;
      if (i >= n) { pos[o + 1] = pos[o + 4] = -1e5; continue; }
      pos[o] = x; pos[o + 1] = yy; pos[o + 2] = z;
      pos[o + 3] = x + 0.05; pos[o + 4] = yy - 0.55; pos[o + 5] = z + 0.03;
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }
  placeLampLights(lamps) {
    for (let i = 0; i < this.lampLights.length; i++) {
      const l = this.lampLights[i];
      const p = lamps[i];
      if (p && this.lampOn > 0.02) {
        l.position.set(p[0], p[1] - 0.3, p[2]);
        l.intensity = 42 * this.lampOn;
      } else l.intensity = 0;
    }
  }
  dispose() {
    this.pmrem.dispose();
    if (this.envRT) this.envRT.dispose();
  }
}
