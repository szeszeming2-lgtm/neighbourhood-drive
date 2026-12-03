// Procedural vehicles: lofted bodies from side-profile curves, wheels, lights, cockpit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { plateTex } from '../world/textures.js';
import { clamp } from '../util.js';

// ---------------- specs (original generic designs) ----------------
export const VEHICLES = {
  hatch: {
    name: 'Compact Hatchback', blurb: 'Light and nimble front-wheel drive', L: 4.1, W: 1.78, H: 1.47, wb: 2.6, frontOH: 0.82, track: 1.52, wheelR: 0.315, wheelW: 0.2,
    mass: 1220, powerKW: 96, torque: 205, drive: 'fwd', gears: [3.55, 2.05, 1.38, 1.03, 0.82, 0.68], final: 4.05, redline: 6600, idle: 850, cyl: 4,
    susp: { rest: 0.36, k: 38000, c: 3000, travel: 0.17 }, cgH: 0.52, maxSteer: 0.64, color: '#2f6fb0', cd: 0.62, bPillar: 0.6, cgZ: 0.24,
    profile: {
      bottom: [[0, 0.42], [0.04, 0.3], [0.1, 0.25], [0.9, 0.26], [0.97, 0.36], [1, 0.46]],
      belt: [[0, 0.6], [0.04, 0.71], [0.12, 0.8], [0.27, 0.88], [0.55, 0.95], [0.86, 0.99], [0.96, 1.0], [1, 0.95]],
      roof: [[0.27, 0.9], [0.32, 1.08], [0.41, 1.38], [0.48, 1.46], [0.8, 1.45], [0.9, 1.38], [0.96, 1.12], [0.995, 1.0]],
      w: [[0, 0.8], [0.04, 0.93], [0.14, 0.99], [0.5, 1], [0.9, 0.99], [0.98, 0.93], [1, 0.86]],
      rw: 0.75, rearCut: true,
    },
  },
  sedan: {
    name: 'Family Sedan', blurb: 'Comfortable, smooth and composed', L: 4.85, W: 1.84, H: 1.45, wb: 2.83, frontOH: 0.95, track: 1.58, wheelR: 0.33, wheelW: 0.22,
    mass: 1520, powerKW: 150, torque: 300, drive: 'fwd', gears: [3.6, 2.2, 1.5, 1.12, 0.87, 0.69], final: 3.7, redline: 6500, idle: 800, cyl: 4,
    susp: { rest: 0.37, k: 42000, c: 3500, travel: 0.17 }, cgH: 0.53, maxSteer: 0.62, color: '#1f4a9c', cd: 0.6, bPillar: 0.575, cgZ: 0.27,
    profile: {
      bottom: [[0, 0.42], [0.04, 0.3], [0.1, 0.24], [0.9, 0.25], [0.96, 0.34], [1, 0.45]],
      belt: [[0, 0.62], [0.03, 0.72], [0.08, 0.8], [0.2, 0.86], [0.3, 0.92], [0.5, 0.96], [0.72, 0.98], [0.82, 1.0], [0.93, 0.99], [0.98, 0.93], [1, 0.8]],
      roof: [[0.3, 0.94], [0.36, 1.14], [0.45, 1.38], [0.52, 1.44], [0.63, 1.45], [0.71, 1.37], [0.78, 1.13], [0.83, 1.0]],
      w: [[0, 0.8], [0.04, 0.92], [0.12, 0.98], [0.5, 1], [0.88, 0.98], [0.97, 0.92], [1, 0.84]],
      rw: 0.74,
    },
  },
  suv: {
    name: 'Urban SUV', blurb: 'All-wheel drive, tall and planted', L: 4.7, W: 1.92, H: 1.72, wb: 2.8, frontOH: 0.9, track: 1.64, wheelR: 0.37, wheelW: 0.24,
    mass: 1880, powerKW: 185, torque: 360, drive: 'awd', gears: [4.0, 2.4, 1.6, 1.2, 0.95, 0.78], final: 3.6, redline: 6200, idle: 780, cyl: 6,
    susp: { rest: 0.42, k: 46000, c: 4200, travel: 0.22 }, cgH: 0.68, maxSteer: 0.6, color: '#3d4a3e', cd: 0.85, bPillar: 0.6, cgZ: 0.2,
    profile: {
      bottom: [[0, 0.52], [0.05, 0.4], [0.12, 0.34], [0.88, 0.34], [0.96, 0.42], [1, 0.52]],
      belt: [[0, 0.78], [0.04, 0.9], [0.12, 0.98], [0.26, 1.04], [0.6, 1.1], [0.9, 1.12], [0.97, 1.1], [1, 1.04]],
      roof: [[0.26, 1.06], [0.31, 1.3], [0.39, 1.66], [0.46, 1.72], [0.85, 1.71], [0.93, 1.64], [0.975, 1.36], [0.995, 1.14]],
      w: [[0, 0.84], [0.04, 0.94], [0.12, 0.99], [0.5, 1], [0.9, 0.99], [0.98, 0.95], [1, 0.9]],
      rw: 0.8, rearCut: true,
    },
  },
  pickup: {
    name: 'Pickup Truck', blurb: 'Big torque, rear-wheel drive, heavy', L: 5.6, W: 2.0, H: 1.9, wb: 3.6, frontOH: 0.92, track: 1.72, wheelR: 0.4, wheelW: 0.26,
    mass: 2350, powerKW: 290, torque: 540, drive: 'rwd', gears: [4.2, 2.6, 1.7, 1.25, 1.0, 0.8], final: 3.4, redline: 5800, idle: 700, cyl: 8,
    susp: { rest: 0.46, k: 62000, c: 5600, travel: 0.24 }, cgH: 0.78, maxSteer: 0.6, color: '#7a1f1f', cd: 0.95, bed: [0.56, 0.99], bPillar: 0.45, cgZ: 0.38,
    profile: {
      bottom: [[0, 0.58], [0.05, 0.46], [0.12, 0.42], [0.9, 0.44], [0.97, 0.52], [1, 0.6]],
      belt: [[0, 0.95], [0.03, 1.05], [0.1, 1.12], [0.28, 1.17], [0.5, 1.2], [0.56, 1.2], [0.6, 1.18], [0.98, 1.18], [1, 1.12]],
      roof: [[0.27, 1.2], [0.31, 1.45], [0.37, 1.84], [0.42, 1.9], [0.52, 1.9], [0.545, 1.62], [0.555, 1.22]],
      w: [[0, 0.88], [0.03, 0.96], [0.1, 1], [0.95, 1], [1, 0.96]],
      rw: 0.82, rearCut: true,
    },
  },
  muscle: {
    name: 'Classic Muscle', blurb: 'Rear-wheel drive V8 with a big voice', L: 4.75, W: 1.86, H: 1.32, wb: 2.75, frontOH: 0.98, track: 1.58, wheelR: 0.34, wheelW: 0.25,
    mass: 1560, powerKW: 320, torque: 560, drive: 'rwd', gears: [2.9, 1.9, 1.35, 1.0, 0.8], final: 3.5, redline: 6400, idle: 750, cyl: 8,
    susp: { rest: 0.35, k: 46000, c: 3800, travel: 0.15 }, cgH: 0.48, maxSteer: 0.6, color: '#b3121a', cd: 0.68, stripes: true, tc: false, cgZ: 0.14,
    profile: {
      bottom: [[0, 0.36], [0.04, 0.26], [0.1, 0.2], [0.9, 0.21], [0.97, 0.3], [1, 0.38]],
      belt: [[0, 0.66], [0.02, 0.74], [0.07, 0.78], [0.3, 0.83], [0.4, 0.85], [0.7, 0.88], [0.86, 0.89], [0.96, 0.88], [1, 0.8]],
      roof: [[0.4, 0.86], [0.45, 1.06], [0.52, 1.28], [0.58, 1.32], [0.66, 1.29], [0.76, 1.08], [0.86, 0.9]],
      w: [[0, 0.86], [0.03, 0.95], [0.1, 0.99], [0.5, 1], [0.9, 1], [0.98, 0.95], [1, 0.9]],
      rw: 0.72,
    },
  },
  sports: {
    name: 'Sports Coupe', blurb: 'Low, light and very quick', L: 4.45, W: 1.9, H: 1.24, wb: 2.62, frontOH: 0.95, track: 1.62, wheelR: 0.34, wheelW: 0.27,
    mass: 1380, powerKW: 310, torque: 470, drive: 'rwd', gears: [3.1, 2.1, 1.6, 1.25, 1.0, 0.82], final: 3.6, redline: 7800, idle: 900, cyl: 6,
    susp: { rest: 0.32, k: 52000, c: 4200, travel: 0.12 }, cgH: 0.44, maxSteer: 0.58, color: '#f2b705', cd: 0.55, cgZ: 0.1,
    profile: {
      bottom: [[0, 0.3], [0.04, 0.2], [0.1, 0.15], [0.9, 0.16], [0.97, 0.25], [1, 0.34]],
      belt: [[0, 0.55], [0.03, 0.62], [0.1, 0.68], [0.3, 0.74], [0.45, 0.8], [0.7, 0.84], [0.9, 0.86], [0.98, 0.82], [1, 0.72]],
      roof: [[0.34, 0.76], [0.4, 0.95], [0.48, 1.18], [0.55, 1.24], [0.62, 1.23], [0.72, 1.12], [0.82, 0.9], [0.9, 0.86]],
      w: [[0, 0.82], [0.03, 0.94], [0.12, 0.99], [0.5, 0.96], [0.8, 1], [0.97, 0.95], [1, 0.88]],
      rw: 0.66,
    },
  },
  van: {
    name: 'Delivery Van', blurb: 'Tall and roomy, steady handling', L: 5.3, W: 2.0, H: 2.35, wb: 3.3, frontOH: 0.95, track: 1.72, wheelR: 0.36, wheelW: 0.23,
    mass: 2200, powerKW: 120, torque: 360, drive: 'rwd', gears: [4.0, 2.4, 1.5, 1.0, 0.8], final: 3.9, redline: 4800, idle: 750, cyl: 4,
    susp: { rest: 0.42, k: 70000, c: 6000, travel: 0.2 }, cgH: 0.85, maxSteer: 0.62, color: '#e9e9e6', cd: 1.05, bPillar: 0.36, cgZ: 0.3, glassEnd: 0.42,
    profile: {
      bottom: [[0, 0.5], [0.04, 0.4], [0.1, 0.36], [0.92, 0.38], [1, 0.45]],
      belt: [[0, 0.85], [0.04, 0.98], [0.12, 1.1], [0.18, 1.18], [1, 1.2]],
      roof: [[0.12, 1.12], [0.18, 1.6], [0.26, 2.2], [0.32, 2.33], [0.995, 2.33], [1, 2.25]],
      w: [[0, 0.9], [0.04, 0.97], [0.12, 1], [1, 1]],
      rw: 0.94, rearCut: true,
    },
  },
  bus: {
    name: 'City Bus', blurb: 'Twelve metres long — take wide turns', L: 12, W: 2.55, H: 3.15, wb: 6.1, frontOH: 2.6, track: 2.1, wheelR: 0.5, wheelW: 0.3,
    mass: 12000, powerKW: 220, torque: 1200, drive: 'rwd', gears: [3.4, 1.9, 1.4, 1.0, 0.75], final: 4.7, redline: 2600, idle: 600, cyl: 6,
    susp: { rest: 0.5, k: 300000, c: 40000, travel: 0.2 }, cgH: 1.1, maxSteer: 0.62, color: '#1f6fb2', cd: 2.4, cgZ: 0.2, pillarEvery: 0.075,
    profile: {
      bottom: [[0, 0.45], [0.02, 0.38], [0.98, 0.38], [1, 0.45]],
      belt: [[0, 1.0], [0.01, 1.15], [1, 1.15]],
      roof: [[0, 1.1], [0.012, 2.6], [0.03, 3.1], [0.985, 3.1], [1, 2.9]],
      w: [[0, 0.95], [0.015, 1], [1, 1]],
      rw: 0.97,
    },
  },
};

// ---------------- interpolation ----------------
function monotone(keys) {
  const n = keys.length;
  const xs = keys.map((k) => k[0]), ys = keys.map((k) => k[1]);
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// ---------------- materials ----------------
let SHARED = null;
export function carMaterials() {
  if (SHARED) return SHARED;
  SHARED = {
    glass: new THREE.MeshPhysicalMaterial({ color: 0x0c1218, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.62, envMapIntensity: 1.4, clearcoat: 1, clearcoatRoughness: 0.02 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.6, metalness: 0.1 }),
    under: new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.9 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdadde0, roughness: 0.12, metalness: 1 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.92 }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.25, metalness: 0.95 }),
    plate: new THREE.MeshStandardMaterial({ map: plateTex(), roughness: 0.5 }),
    interior: new THREE.MeshStandardMaterial({ color: 0x232427, roughness: 0.85, side: THREE.FrontSide }),
    shell: new THREE.MeshStandardMaterial({ color: 0x3b3c40, roughness: 0.9 }),
    headliner: new THREE.MeshStandardMaterial({ color: 0x6d6b67, roughness: 0.95 }),
    seat: new THREE.MeshStandardMaterial({ color: 0x232326, roughness: 0.8 }),
    hidden: new THREE.MeshBasicMaterial({ visible: false }),
    tonneau: new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.75 }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x3a0606, roughness: 0.08, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.3 }),
    gloss: new THREE.MeshPhysicalMaterial({ color: 0x0c0c0d, roughness: 0.18, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }),
  };
  return SHARED;
}
export function makePaint(color) {
  return new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), metalness: 0.6, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.5 });
}
export function makeLightMats() {
  return {
    head: new THREE.MeshStandardMaterial({ color: 0xf4f6f8, emissive: 0xfff4e0, emissiveIntensity: 0.2, roughness: 0.1, metalness: 0.2 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x6a0a0a, emissive: 0xff1a10, emissiveIntensity: 0.25, roughness: 0.25 }),
    rev: new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.2 }),
    indL: new THREE.MeshStandardMaterial({ color: 0x8a5a10, emissive: 0xff9a10, emissiveIntensity: 0, roughness: 0.3 }),
    indR: new THREE.MeshStandardMaterial({ color: 0x8a5a10, emissive: 0xff9a10, emissiveIntensity: 0, roughness: 0.3 }),
  };
}

// ---------------- body loft ----------------
// Returns {geo (with groups 0 paint,1 glass,2 trim,3 under,4 stripe/tonneau), sample fns}
function loftBody(spec, stations = 44, lowpoly = false) {
  const P = spec.profile;
  const L = spec.L, HW = spec.W / 2;
  const fBottom = monotone(P.bottom), fBelt = monotone(P.belt), fW = monotone(P.w);
  const rk = P.roof;
  const r0 = rk[0][0], r1 = rk[rk.length - 1][0];
  const fRoofRaw = monotone(rk);
  const roofAt = (t) => (t <= r0 || t >= r1 ? fBelt(t) : Math.max(fBelt(t), fRoofRaw(t)));
  const zFront = L / 2;
  const axF = zFront - spec.frontOH, axR = axF - spec.wb;
  const archR = spec.wheelR + 0.06;
  const bottomAt = (t) => {
    const z = zFront - t * L;
    let b = fBottom(t);
    for (const ax of [axF, axR]) {
      const dz = z - ax;
      if (Math.abs(dz) < archR) b = Math.max(b, spec.wheelR + Math.sqrt(archR * archR - dz * dz) * 0.96);
    }
    return b;
  };
  const rows = [];
  const tList = [];
  for (let i = 0; i <= stations; i++) {
    let t = i / stations;
    t = 0.5 - 0.5 * Math.cos(t * Math.PI) * 0.15 + (t - 0.5) * 0.85; // slightly denser near ends
    tList.push(clamp(t, 0, 1));
  }
  // cross-section points (right half, x >= 0), from bottom centre to roof centre
  const section = (t) => {
    const w = fW(t) * HW;
    const bot = bottomAt(t);
    const belt = fBelt(t);
    const roof = roofAt(t);
    const cab = clamp((roof - belt) / 0.22, 0, 1);
    const rw = P.rw * HW * (0.94 + 0.06 * fW(t));
    const crown = 0.035;
    const side = (belt - bot);
    const pts = [
      [0, bot],
      [w * 0.86, bot],
      [w * 0.985, bot + Math.min(0.09, side * 0.25)],
      [w, bot + side * 0.45],
      [w * 0.985, belt - 0.05],
      [w * 0.93, belt],
    ];
    const g0 = w * 0.88;
    // hood/deck version
    const hood = [[w * 0.86, belt + 0.008], [w * 0.62, belt + crown * 0.7], [0.28 * (w / HW) * HW * 0.9, belt + crown * 0.92], [0.08, belt + crown], [0, belt + crown]];
    const cabin = [[g0, belt + 0.015], [rw, roof - 0.05], [rw * 0.84, roof - 0.005], [0.08, roof + 0.012], [0, roof + 0.012]];
    for (let k = 0; k < 5; k++) pts.push([hood[k][0] + (cabin[k][0] - hood[k][0]) * cab, hood[k][1] + (cabin[k][1] - hood[k][1]) * cab]);
    // stripe split point between [8] and [9]: insert x=0.28 point
    return { pts, cab, roof, belt };
  };
  const secs = tList.map(section);
  const M = secs[0].pts.length; // 11 right-side points (0..10), point 0 and 10 at x=0
  // ring: right 0..10, then left 9..1
  const ringIdx = [];
  for (let k = 0; k < M; k++) ringIdx.push([k, 1]);
  for (let k = M - 2; k >= 1; k--) ringIdx.push([k, -1]);
  const R = ringIdx.length;
  const pos = [];
  for (let i = 0; i < secs.length; i++) {
    const z = zFront - tList[i] * L;
    for (const [k, sg] of ringIdx) {
      const p = secs[i].pts[k];
      pos.push(p[0] * sg, p[1], z);
    }
  }
  // classify each quad (between station i,i+1 and ring seg j,j+1)
  const groups = [[], [], [], [], []];
  const segKind = (k) => k; // right-side index of segment start
  const bed = spec.bed;
  for (let i = 0; i < secs.length - 1; i++) {
    const A = secs[i], B = secs[i + 1];
    const dz = Math.abs(tList[i + 1] - tList[i]) * L;
    const slope = Math.abs(B.roof - A.roof) / (dz || 1);
    const cab = Math.min(A.cab, B.cab);
    const tm = (tList[i] + tList[i + 1]) / 2;
    for (let j = 0; j < R; j++) {
      const j2 = (j + 1) % R;
      // map ring segment to right-side segment index
      const [ka] = ringIdx[j], [kb] = ringIdx[j2];
      const k = Math.min(ka, kb); // segment between k and k+1 (mirrored)
      let g = 0;
      if (k === 0) g = 3;
      else if (k >= 1 && k <= 5) g = 0;
      else if (k === 6) {
        // side window (glass right up to a thin A-pillar)
        g = cab > 0.55 ? 1 : 0;
        if (g === 1 && spec.bPillar && Math.abs(tm - spec.bPillar) < 0.016) g = 2;
        if (g === 1 && spec.glassEnd && tm > spec.glassEnd) g = 0;
        if (g === 1 && spec.pillarEvery && tm > 0.05 && tm % spec.pillarEvery < 0.012) g = 2;
      } else if (k === 7) {
        g = 0; // roof rail / A-pillar
      } else {
        g = cab > 0.35 && slope > 0.32 ? 1 : 0;
        if (k === 8 && g === 0 && spec.stripes) g = 4;
      }
      if (bed && tm > bed[0] && tm < bed[1] && k >= 7) g = 4;
      const a = i * R + j, b = i * R + j2, c = (i + 1) * R + j2, d = (i + 1) * R + j;
      // outward winding: ring goes right side bottom->top then left top->bottom; stations front->back
      groups[g].push(a, d, b, b, d, c);
    }
  }
  // end caps
  const cap = (i, flip) => {
    const base = pos.length / 3;
    let cx = 0, cy = 0;
    const s = secs[i];
    for (const p of s.pts) cy += p[1];
    cy /= s.pts.length;
    const z = zFront - tList[i] * L;
    pos.push(cx, cy, z);
    for (let j = 0; j < R; j++) {
      const a = i * R + j, b = i * R + ((j + 1) % R);
      if (flip) groups[0].push(base, a, b);
      else groups[0].push(base, b, a);
    }
  };
  cap(0, true);
  cap(secs.length - 1, false);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const idx = [];
  let start = 0;
  for (let g = 0; g < groups.length; g++) {
    idx.push(...groups[g]);
    geo.addGroup(start, groups[g].length, g);
    start += groups[g].length;
  }
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, fBelt, roofAt, fW, bottomAt, axF, axR, zFront, tAtZ: (z) => (zFront - z) / L };
}

function wheelGeos(R, W, lowpoly) {
  const seg = lowpoly ? 12 : 26;
  // tyre: lathe profile
  const prof = [];
  const sw = W / 2, rr = R * 0.7;
  const k = 6;
  prof.push(new THREE.Vector2(rr, -sw));
  for (let i = 0; i <= k; i++) {
    const a = -Math.PI / 2 + (i / k) * Math.PI;
    prof.push(new THREE.Vector2(R - 0.05 + Math.cos(a) * 0.05, Math.sin(a) * (sw - 0.005)));
  }
  prof.push(new THREE.Vector2(rr, sw));
  const tyre = new THREE.LatheGeometry(prof, seg);
  tyre.rotateZ(Math.PI / 2);
  // rim: disc + spokes
  const parts = [];
  const disc = new THREE.CylinderGeometry(rr * 0.98, rr * 0.98, W * 0.6, seg, 1, false);
  disc.rotateZ(Math.PI / 2);
  parts.push(disc.toNonIndexed());
  if (!lowpoly) {
    const hub = new THREE.CylinderGeometry(rr * 0.25, rr * 0.3, W * 0.72, 12);
    hub.rotateZ(Math.PI / 2);
    parts.push(hub.toNonIndexed());
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.BoxGeometry(W * 0.12, rr * 0.78, rr * 0.16);
      sp.translate(W * 0.33, rr * 0.45, 0);
      sp.rotateX((i / 5) * Math.PI * 2);
      parts.push(sp.toNonIndexed());
    }
  }
  const rim = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }));
  return { tyre, rim };
}

// Build a complete car. opts: {interior, lowpoly, color}
const loftCache = new Map();
export function buildCar(key, opts = {}) {
  const spec = VEHICLES[key];
  const lowpoly = !!opts.lowpoly;
  const ck = key + (lowpoly ? ':lo' : ':hi');
  if (!loftCache.has(ck)) loftCache.set(ck, loftBody(spec, lowpoly ? 22 : 46, lowpoly));
  const body = loftCache.get(ck);
  const SM = carMaterials();
  const paint = opts.paint || makePaint(opts.color || spec.color);
  const stripe = spec.stripes && opts.stripes !== false ? new THREE.MeshPhysicalMaterial({ color: 0xf2f2f0, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 }) : paint;
  const lights = opts.lightMats || makeLightMats();
  const group = new THREE.Group();
  const bodyMesh = new THREE.Mesh(body.geo, [paint, SM.glass, SM.trim, SM.under, spec.bed ? SM.tonneau : stripe]);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = !lowpoly;
  group.add(bodyMesh);
  const tF = body.tAtZ(body.zFront - 0.05), tR = body.tAtZ(-spec.L / 2 + 0.05);
  const beltF = body.fBelt(0.05), beltR = body.fBelt(0.95);
  const wF = body.fW(0.04) * spec.W / 2, wR = body.fW(0.96) * spec.W / 2;
  const zF = body.zFront, zR = -spec.L / 2;
  void tF; void tR;
  // headlights
  const hlGeo = new THREE.SphereGeometry(0.5, 14, 8);
  hlGeo.scale(spec.W * 0.13, 0.09, 0.09);
  const headY = beltF - 0.12;
  for (const s of [1, -1]) {
    const h = new THREE.Mesh(hlGeo, lights.head);
    h.position.set(s * (wF - spec.W * 0.13 * 0.55), headY, zF - 0.06);
    group.add(h);
    if (spec.L < 8) {
      // modern tail lights: glossy dark-red lens with an L-shaped LED line that glows (brighter when braking)
      const lw = spec.W * 0.27, lh = 0.13, ly = beltR - 0.1, lx = s * (wR - lw * 0.5 - 0.02);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(lw, lh, 0.05), SM.lens);
      lens.position.set(lx, ly, zR + 0.03);
      group.add(lens);
      const h1 = new THREE.Mesh(new THREE.BoxGeometry(lw * 0.86, 0.024, 0.02), lights.tail);
      h1.position.set(lx, ly + lh * 0.22, zR - 0.002);
      group.add(h1);
      const v1 = new THREE.Mesh(new THREE.BoxGeometry(0.024, lh * 0.78, 0.02), lights.tail);
      v1.position.set(lx + s * lw * 0.42, ly, zR - 0.002);
      group.add(v1);
    } else {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.22, 0.09, 0.06), lights.tail);
      tl.position.set(s * (wR - spec.W * 0.13), beltR - 0.1, zR + 0.03);
      group.add(tl);
    }
    const rv = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.05), lights.rev);
    rv.position.set(s * (wR - spec.W * 0.27), beltR - 0.1, zR + 0.03);
    group.add(rv);
    const ind = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.05), s > 0 ? lights.indL : lights.indR);
    ind.position.set(s * (wF - 0.08), headY - 0.1, zF - 0.1);
    group.add(ind);
    const ind2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.05), s > 0 ? lights.indL : lights.indR);
    ind2.position.set(s * (wR - 0.06), beltR - 0.19, zR + 0.04);
    group.add(ind2);
  }
  if (spec.L < 6.5) {
    // rear diffuser, twin exhaust tips and (on saloons/coupés) a small boot-lid spoiler
    const by = body.bottomAt(0.985);
    const dif = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.74, 0.15, 0.1), SM.gloss);
    dif.position.set(0, by + 0.07, zR + 0.06);
    group.add(dif);
    const exG = new THREE.CylinderGeometry(0.048, 0.048, 0.14, 16, 1, true).rotateX(Math.PI / 2);
    for (const s of [1, -1]) for (const k of spec.cyl >= 6 ? [0, 1] : [0]) {
      const ex = new THREE.Mesh(exG, SM.chrome);
      ex.position.set(s * (spec.W * 0.28 + k * 0.11), by + 0.05, zR + 0.02);
      group.add(ex);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(0.04, 14).rotateY(Math.PI), SM.under);
      inner.position.set(s * (spec.W * 0.28 + k * 0.11), by + 0.05, zR - 0.045);
      group.add(inner);
    }
    if (/sedan|sports|muscle/.test(key)) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.62, 0.025, 0.09), paint);
      sp.position.set(0, beltR + 0.012, zR + 0.11);
      sp.rotation.x = -0.18;
      sp.castShadow = true;
      group.add(sp);
    }
  }
  // grille
  const grille = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.42, Math.max(0.12, (beltF - body.bottomAt(0.02)) * 0.4), 0.05), SM.trim);
  grille.position.set(0, headY - 0.06, zF - 0.02);
  group.add(grille);
  // plates
  const plateG = new THREE.PlaneGeometry(0.52, 0.13);
  const pf = new THREE.Mesh(plateG, SM.plate);
  pf.position.set(0, body.bottomAt(0.02) + 0.12, zF + 0.012);
  group.add(pf);
  const pr = new THREE.Mesh(plateG, SM.plate);
  pr.position.set(0, beltR - 0.28, zR - 0.012);
  pr.rotation.y = Math.PI;
  group.add(pr);
  // mirrors
  const rk = spec.profile.roof;
  const tWs = rk[0][0] + 0.03;
  const zWs = body.zFront - tWs * spec.L;
  const mirG = new THREE.BoxGeometry(0.17, 0.11, 0.08);
  const mirGlassG = new THREE.PlaneGeometry(0.14, 0.085);
  for (const s of [1, -1]) {
    const m = new THREE.Mesh(mirG, paint);
    m.position.set(s * (body.fW(tWs) * spec.W / 2 + 0.07), body.fBelt(tWs) + 0.09, zWs - 0.12);
    m.castShadow = true;
    const gl = new THREE.Mesh(mirGlassG, SM.chrome);
    gl.position.z = -0.041;
    gl.rotation.y = Math.PI;
    m.add(gl);
    group.add(m);
  }
  // wheels
  const wg = wheelGeos(spec.wheelR, spec.wheelW, lowpoly);
  const wheels = [];
  for (const [ax, front] of [[body.axF, true], [body.axR, false]])
    for (const s of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.position.set(s * spec.track / 2, spec.wheelR, ax);
      const spin = new THREE.Group();
      const t = new THREE.Mesh(wg.tyre, SM.tire);
      const r = new THREE.Mesh(wg.rim, SM.rim);
      t.castShadow = true;
      if (s < 0) { t.rotation.y = Math.PI; r.rotation.y = Math.PI; }
      spin.add(t, r);
      pivot.add(spin);
      group.add(pivot);
      wheels.push({ pivot, spin, front, side: s, baseY: spec.wheelR, ax });
    }
  // arch liners (dark) so you can't see through the wheel wells
  if (!lowpoly) {
    const liner = new THREE.CylinderGeometry(spec.wheelR + 0.07, spec.wheelR + 0.07, spec.W * 0.92, 16, 1, true, -Math.PI / 2, Math.PI);
    liner.rotateZ(Math.PI / 2);
    for (const ax of [body.axF, body.axR]) {
      const m = new THREE.Mesh(liner, SM.under);
      m.material = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 1, side: THREE.BackSide });
      m.position.set(0, spec.wheelR, ax);
      group.add(m);
    }
  }
  let cockpit = null;
  if (opts.interior) cockpit = buildCockpit(spec, body, opts.leftHand, paint);
  if (cockpit) group.add(cockpit.group);
  return { group, body: bodyMesh, wheels, lights, paint, spec, geom: body, cockpit, stripe };
}

// ---------------- cockpit ----------------
function buildCockpit(spec, body, leftHandTraffic, paint) {
  const SM = carMaterials();
  const g = new THREE.Group();
  // interior shell: inverted, slightly shrunk body using trim/headliner materials (glass hidden)
  const shell = body.geo.clone();
  const p = shell.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * 0.975, p.getY(i) * 0.985 + 0.01, p.getZ(i) * 0.985);
  const idx = shell.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  shell.computeVertexNormals();
  const shellMesh = new THREE.Mesh(shell, [SM.shell, SM.hidden, SM.interior, SM.interior, SM.headliner]);
  g.add(shellMesh);
  const rk = spec.profile.roof;
  const tWs = rk[0][0];
  const zCowl = body.zFront - (tWs + 0.02) * spec.L;
  const belt = body.fBelt(tWs + 0.05);
  const driverX = leftHandTraffic ? -0.37 : 0.37;
  const dashZ = zCowl - 0.28;
  // dashboard
  const dash = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.9, 0.22, 0.5), SM.interior);
  dash.position.set(0, belt - 0.16, dashZ + 0.04);
  g.add(dash);
  const top = new THREE.Mesh(new THREE.BoxGeometry(spec.W * 0.88, 0.04, 0.5), new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.9 }));
  top.position.set(0, belt - 0.04, dashZ + 0.08);
  top.rotation.x = -0.12;
  g.add(top);
  // instrument cluster (canvas, updated by game)
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 192;
  const clusterTex = new THREE.CanvasTexture(cv);
  clusterTex.colorSpace = THREE.SRGBColorSpace;
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.17), new THREE.MeshBasicMaterial({ map: clusterTex, toneMapped: false }));
  cluster.position.set(driverX, belt - 0.07, dashZ - 0.19);
  cluster.rotation.x = -0.25;
  cluster.rotation.y = Math.PI;
  g.add(cluster);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.04, 0.16), SM.interior);
  hood.position.set(driverX, belt + 0.02, dashZ - 0.15);
  g.add(hood);
  // centre screen
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.15), new THREE.MeshStandardMaterial({ color: 0x0a1420, emissive: 0x16324a, emissiveIntensity: 0.6, roughness: 0.2 }));
  screen.position.set(0, belt - 0.1, dashZ - 0.22);
  screen.rotation.set(-0.2, Math.PI, 0);
  g.add(screen);
  // steering wheel
  const wheel = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.017, 8, 28), new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 }));
  wheel.add(rim);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.05, 16), SM.interior);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  for (const a of [0, 2.4, -2.4]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.012), SM.interior);
    sp.position.set(Math.sin(a) * 0.09, Math.cos(a) * -0.09, 0);
    sp.rotation.z = -a;
    wheel.add(sp);
  }
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.35, 8), SM.interior);
  col.rotation.x = Math.PI / 2;
  col.position.set(0, 0, 0.18);
  const wheelMount = new THREE.Group();
  wheelMount.position.set(driverX, belt - 0.15, dashZ - 0.42);
  wheelMount.rotation.x = 0.5;
  wheelMount.add(wheel, col);
  g.add(wheelMount);
  // seats (kept inside the cabin, e.g. the short pickup cab)
  const zCabEnd = body.zFront - rk[rk.length - 1][0] * spec.L;
  const seatZ = Math.max(dashZ - 1.15, zCabEnd + 0.5);
  for (const sx of [0.37, -0.37]) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), SM.seat);
    base.position.set(sx, belt - 0.5, seatZ);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.62, 0.12), SM.seat);
    back.position.set(sx, belt - 0.12, seatZ - 0.28);
    back.rotation.x = -0.18;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 0.1), SM.seat);
    head.position.set(sx, belt + 0.3, seatZ - 0.36);
    g.add(base, back, head);
  }
  const console = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.8), SM.interior);
  console.position.set(0, belt - 0.42, Math.max(dashZ - 0.6, seatZ + 0.25));
  g.add(console);
  // rear-view mirror (texture assigned by game when available)
  const roofY = body.roofAt(tWs + 0.1);
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.075), new THREE.MeshBasicMaterial({ color: 0x334455, toneMapped: false }));
  mirror.position.set(0, Math.min(roofY - 0.13, belt + 0.38), zCowl - 0.12);
  mirror.rotation.y = Math.PI;
  const mframe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.03), SM.trim);
  mframe.position.copy(mirror.position);
  mframe.position.z += 0.02;
  g.add(mframe, mirror);
  const eye = new THREE.Vector3(driverX, belt + 0.31, seatZ - 0.02);
  return { group: g, wheel, cluster: { canvas: cv, tex: clusterTex }, mirror, eye, shellMesh, driverX };
}

// Draw the instrument cluster (speed + rpm dials).
export function drawCluster(c, speedVal, unit, rpm, redline, gear, fuelish = 0.7) {
  const g = c.canvas.getContext('2d');
  const W = 512, H = 192;
  g.fillStyle = '#050607';
  g.fillRect(0, 0, W, H);
  const dial = (cx, val, max, label, red) => {
    const r = 82, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    g.lineWidth = 3;
    g.strokeStyle = '#3a3f46';
    g.beginPath();
    g.arc(cx, 100, r, a0, a1);
    g.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = a0 + (a1 - a0) * (i / 10);
      g.strokeStyle = red && i >= 8 ? '#ff3b30' : '#c9d1d9';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (r - 4), 100 + Math.sin(a) * (r - 4));
      g.lineTo(cx + Math.cos(a) * (r - 14), 100 + Math.sin(a) * (r - 14));
      g.stroke();
    }
    const a = a0 + (a1 - a0) * Math.min(1, val / max);
    g.strokeStyle = '#ff6a2a';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(cx, 100);
    g.lineTo(cx + Math.cos(a) * (r - 10), 100 + Math.sin(a) * (r - 10));
    g.stroke();
    g.fillStyle = '#9aa4ae';
    g.font = '15px Arial';
    g.textAlign = 'center';
    g.fillText(label, cx, 150);
  };
  dial(110, speedVal, unit === 'mph' ? 140 : 220, unit, false);
  dial(402, rpm, redline * 1.15, 'x1000 rpm', true);
  g.fillStyle = '#e8eef4';
  g.font = 'bold 40px Arial';
  g.textAlign = 'center';
  g.fillText(String(Math.round(speedVal)), 256, 92);
  g.font = 'bold 26px Arial';
  g.fillStyle = '#7fd1ff';
  g.fillText(gear, 256, 136);
  c.tex.needsUpdate = true;
}

// ---------------- low-poly parked car kit (instanced, vertex coloured) ----------------
let PK = null;
export function parkedCarKit() {
  if (PK) return PK;
  const types = [];
  for (const key of ['hatch', 'sedan', 'suv', 'sedan']) {
    const spec = VEHICLES[key];
    const b = loftBody(spec, 14, true);
    const geo = b.geo.toNonIndexed();
    // vertex colours by group
    const col = new Float32Array(geo.attributes.position.count * 3);
    const shade = [1, 0.09, 0.08, 0.05, 1];
    for (const gr of b.geo.groups) {
      for (let i = gr.start; i < gr.start + gr.count; i++) {
        const k = shade[gr.materialIndex];
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.clearGroups();
    const parts = [geo];
    const wg = new THREE.CylinderGeometry(spec.wheelR, spec.wheelR, spec.wheelW, 10);
    wg.rotateZ(Math.PI / 2);
    for (const ax of [b.axF, b.axR])
      for (const s of [1, -1]) {
        const w = wg.clone().toNonIndexed();
        w.translate(s * spec.track / 2, spec.wheelR, ax);
        const c = new Float32Array(w.attributes.position.count * 3).fill(0.04);
        w.setAttribute('color', new THREE.BufferAttribute(c, 3));
        w.deleteAttribute('uv');
        parts.push(w);
      }
    geo.deleteAttribute('uv');
    const merged = mergeGeometries(parts.map((p) => { if (p.attributes.uv) p.deleteAttribute('uv'); return p; }));
    types.push({ geo: merged, len: spec.L, width: spec.W });
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.4 });
  PK = { types, mat };
  return PK;
}
