// Motorbike, helicopter and speedboat: specs, models and physics, plus dispatchers for every vehicle.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLES, buildCar, carMaterials, makePaint, makeLightMats } from './carmodels.js';
import { Vehicle } from './physics.js';
import { clamp, lerp, wrapAngle } from '../util.js';

const G = 9.81;

export const OTHER_VEHICLES = {
  moto: {
    kind: 'bike', name: 'Motorbike', blurb: 'Lean into the corners', L: 2.15, W: 0.8, H: 1.25, wb: 1.45, frontOH: 0.36, track: 0.42, wheelR: 0.31, wheelW: 0.16,
    mass: 300, powerKW: 75, torque: 95, drive: 'rwd', gears: [2.8, 1.95, 1.5, 1.22, 1.03, 0.9], final: 5.2, redline: 10500, idle: 1300, cyl: 2,
    susp: { rest: 0.3, k: 26000, c: 2200, travel: 0.14 }, cgH: 0.62, maxSteer: 0.5, color: '#e11d48', cd: 0.4, cgZ: 0.05,
  },
  heli: {
    kind: 'heli', name: 'Helicopter', blurb: 'Fly over your neighbourhood and land on roofs', L: 11, W: 2.2, H: 3.2, mass: 1450, color: '#f5f5f2',
    powerKW: 450, cyl: 0, redline: 520, idle: 0,
  },
  boat: {
    kind: 'boat', name: 'Speedboat', blurb: 'Needs a lake, river or the sea nearby', L: 6.2, W: 2.3, H: 1.6, mass: 1300, color: '#0e7490',
    powerKW: 150, cyl: 6, redline: 5800, idle: 800,
  },
};
export const ALL_VEHICLES = { ...VEHICLES, ...OTHER_VEHICLES };
export const kindOf = (key) => (ALL_VEHICLES[key] && ALL_VEHICLES[key].kind) || 'car';

// ---------------- models ----------------
function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function person(skin = 0xe0ac84, jacket = 0x222831) {
  const g = new THREE.Group();
  const J = new THREE.MeshStandardMaterial({ color: jacket, roughness: 0.8 });
  const S = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
  const H = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.3 });
  const torso = mesh(new THREE.CapsuleGeometry(0.17, 0.4, 4, 10), J, 0, 0.32, 0);
  torso.rotation.x = 0.55;
  const head = mesh(new THREE.SphereGeometry(0.15, 14, 10), H, 0, 0.72, 0.22);
  const visor = mesh(new THREE.BoxGeometry(0.2, 0.06, 0.05), new THREE.MeshStandardMaterial({ color: 0x1b2a3a, roughness: 0.1, metalness: 0.5 }), 0, 0.73, 0.36);
  g.add(torso, head, visor);
  for (const s of [1, -1]) {
    const arm = mesh(new THREE.CapsuleGeometry(0.05, 0.42, 4, 8), J, s * 0.2, 0.42, 0.28);
    arm.rotation.x = 1.15;
    const leg = mesh(new THREE.CapsuleGeometry(0.07, 0.45, 4, 8), J, s * 0.15, -0.05, 0.12);
    leg.rotation.x = 1.4;
    const shin = mesh(new THREE.CapsuleGeometry(0.06, 0.4, 4, 8), J, s * 0.17, -0.25, 0.32);
    g.add(arm, leg, shin);
    const hand = mesh(new THREE.SphereGeometry(0.05, 8, 6), S, s * 0.22, 0.32, 0.5);
    g.add(hand);
  }
  return g;
}

function buildBike(spec, opts) {
  const SM = carMaterials();
  const paint = opts.paint || makePaint(opts.color || spec.color);
  const lights = opts.lightMats || makeLightMats();
  const group = new THREE.Group();
  const lean = new THREE.Group(); // visual lean happens here
  group.add(lean);
  const axF = spec.L / 2 - spec.frontOH, axR = axF - spec.wb;
  const R = spec.wheelR;
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.6, metalness: 0.4 });
  const tyreG = new THREE.TorusGeometry(R - 0.055, 0.06, 10, 28);
  tyreG.rotateY(Math.PI / 2);
  const rimG = new THREE.CylinderGeometry(R - 0.11, R - 0.11, 0.06, 20);
  rimG.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const [ax, front] of [[axF, true], [axR, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, R, ax);
    const spin = new THREE.Group();
    spin.add(mesh(tyreG, SM.tire), mesh(rimG, SM.rim));
    pivot.add(spin);
    lean.add(pivot);
    wheels.push({ pivot, spin, front, side: 1, baseY: R, ax });
  }
  // frame, tank, seat, fork, bars, exhaust, lights
  lean.add(mesh(new THREE.BoxGeometry(0.12, 0.12, spec.wb * 0.75), dark, 0, R + 0.25, (axF + axR) / 2));
  const tank = mesh(new THREE.SphereGeometry(0.5, 16, 10), paint, 0, R + 0.52, axF - 0.48);
  tank.scale.set(0.42, 0.42, 0.85);
  lean.add(tank);
  const seat = mesh(new THREE.BoxGeometry(0.28, 0.1, 0.65), new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }), 0, R + 0.5, axR + 0.45);
  lean.add(seat);
  const tail = mesh(new THREE.BoxGeometry(0.24, 0.16, 0.4), paint, 0, R + 0.5, axR + 0.05);
  tail.rotation.x = -0.25;
  lean.add(tail);
  const fork = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 8), SM.chrome, 0, R + 0.32, axF - 0.08);
  fork.rotation.x = -0.4;
  lean.add(fork);
  const bars = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 8), dark, 0, R + 0.7, axF - 0.22);
  bars.rotation.z = Math.PI / 2;
  lean.add(bars);
  const engine = mesh(new THREE.BoxGeometry(0.34, 0.32, 0.42), SM.chrome, 0, R + 0.08, (axF + axR) / 2 + 0.05);
  lean.add(engine);
  const ex = mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.9, 10), SM.chrome, 0.2, R - 0.02, axR + 0.25);
  ex.rotation.x = Math.PI / 2 - 0.12;
  lean.add(ex);
  const hl = mesh(new THREE.SphereGeometry(0.09, 12, 8), lights.head, 0, R + 0.6, axF - 0.02);
  const tl = mesh(new THREE.BoxGeometry(0.14, 0.05, 0.04), lights.tail, 0, R + 0.55, axR - 0.16);
  lean.add(hl, tl);
  const rider = person();
  rider.position.set(0, R + 0.62, axR + 0.5);
  lean.add(rider);
  return { group, lean, body: tank, wheels, lights, paint, spec, cockpit: null, eye: new THREE.Vector3(0, R + 1.45, axR + 0.75) };
}

function buildHeli(spec, opts) {
  const paint = opts.paint || makePaint(opts.color || spec.color);
  const SM = carMaterials();
  const lights = opts.lightMats || makeLightMats();
  const group = new THREE.Group();
  const accent = new THREE.MeshPhysicalMaterial({ color: 0x1f2937, roughness: 0.35, metalness: 0.4, clearcoat: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.45, metalness: 0.8 });
  // cabin pod
  const pod = mesh(new THREE.SphereGeometry(1, 28, 18), paint, 0, 1.55, 1.0);
  pod.scale.set(1.05, 1.0, 2.0);
  group.add(pod);
  const glass = mesh(new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), SM.glass, 0, 1.62, 1.75);
  glass.scale.set(0.98, 0.95, 1.4);
  glass.rotation.x = 1.05;
  group.add(glass);
  const stripe = mesh(new THREE.BoxGeometry(2.12, 0.18, 2.8), accent, 0, 1.25, 0.6);
  group.add(stripe);
  // tail boom + fins
  const boom = mesh(new THREE.CylinderGeometry(0.16, 0.42, 5.2, 14), paint, 0, 1.85, -3.2);
  boom.rotation.x = Math.PI / 2;
  group.add(boom);
  const fin = mesh(new THREE.BoxGeometry(0.08, 1.2, 0.8), accent, 0, 2.35, -5.6);
  fin.rotation.x = -0.35;
  const hfin = mesh(new THREE.BoxGeometry(1.6, 0.06, 0.45), accent, 0, 1.85, -4.9);
  group.add(fin, hfin);
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.12, 2.5, -5.85);
  for (let i = 0; i < 2; i++) {
    const b = mesh(new THREE.BoxGeometry(0.03, 1.3, 0.12), metal);
    b.rotation.x = (i * Math.PI) / 2;
    tailRotor.add(b);
  }
  group.add(tailRotor);
  // mast + main rotor
  group.add(mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 10), metal, 0, 2.75, 0.6));
  const rotor = new THREE.Group();
  rotor.position.set(0, 3.12, 0.6);
  for (let i = 0; i < 4; i++) {
    const b = mesh(new THREE.BoxGeometry(5.4, 0.05, 0.3), accent);
    b.position.x = 2.7;
    const arm = new THREE.Group();
    arm.rotation.y = (i * Math.PI) / 2;
    arm.add(b);
    rotor.add(arm);
  }
  rotor.add(mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 12), metal));
  const disc = new THREE.Mesh(new THREE.CircleGeometry(5.5, 40), new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  disc.rotation.x = -Math.PI / 2;
  rotor.add(disc);
  group.add(rotor);
  // skids
  for (const s of [1, -1]) {
    const skid = mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 8), metal, s * 1.0, 0.1, 0.9);
    skid.rotation.x = Math.PI / 2;
    group.add(skid);
    for (const z of [0.1, 1.7]) {
      const st = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.85, 6), metal, s * 0.85, 0.5, z);
      st.rotation.z = s * 0.35;
      group.add(st);
    }
  }
  // lights: nav + landing light
  const red = new THREE.MeshBasicMaterial({ color: 0xff2020 }), green = new THREE.MeshBasicMaterial({ color: 0x20ff40 });
  group.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), red, -1.08, 1.5, 0.6), mesh(new THREE.SphereGeometry(0.07, 8, 6), green, 1.08, 1.5, 0.6));
  const beacon = new THREE.MeshBasicMaterial({ color: 0xff3030 });
  group.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), beacon, 0, 2.62, -0.6));
  group.add(mesh(new THREE.SphereGeometry(0.12, 10, 8), lights.head, 0, 0.75, 2.6));
  const pilot = person(0xe0ac84, 0x2f3e46);
  pilot.position.set(0.4, 1.12, 1.6);
  pilot.scale.setScalar(0.95);
  group.add(pilot);
  const animate = (st, dt) => {
    rotor.rotation.y += st.rotorSpin * dt;
    tailRotor.rotation.x += st.rotorSpin * 4.5 * dt;
    disc.material.opacity = clamp(st.rotorSpin / 30, 0, 1) * 0.18;
    beacon.color.setScalar(Math.sin(performance.now() / 180) > 0.6 ? 1 : 0.15).r = 1;
  };
  return { group, body: pod, wheels: [], lights, paint, spec, cockpit: null, eye: new THREE.Vector3(0.4, 2.05, 2.0), animate };
}

function buildBoat(spec, opts) {
  const paint = opts.paint || makePaint(opts.color || spec.color);
  const SM = carMaterials();
  const lights = opts.lightMats || makeLightMats();
  const group = new THREE.Group();
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf3f4f1, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  // hull: lofted V sections from stern (t=0) to bow (t=1)
  const N = 24, L = spec.L, HW = spec.W / 2;
  const pos = [], idx = [];
  const section = (t) => {
    const w = HW * (t < 0.6 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.6) / 0.4) ** 2)));
    const keel = -0.55 * (1 - 0.6 * t) + (t > 0.85 ? (t - 0.85) * 2.2 : 0);
    const deck = 0.55 + t * 0.2;
    return [[0, keel], [w * 0.55, keel + 0.18], [w, 0.05], [w * 1.02, deck], [0, deck + 0.04]];
  };
  const ringPts = (t) => {
    const s = section(t);
    const z = -L / 2 + t * L;
    const right = s.map(([x, y]) => [x, y, z]);
    const left = s.slice(1, -1).reverse().map(([x, y]) => [-x, y, z]);
    return right.concat(left);
  };
  const R0 = ringPts(0).length;
  for (let i = 0; i <= N; i++) for (const p of ringPts(i / N)) pos.push(...p);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < R0; j++) {
      const a = i * R0 + j, b = i * R0 + ((j + 1) % R0), c = (i + 1) * R0 + ((j + 1) % R0), d = (i + 1) * R0 + j;
      idx.push(a, b, d, b, c, d);
    }
  // transom cap
  const base = pos.length / 3;
  pos.push(0, 0.2, -L / 2);
  for (let j = 0; j < R0; j++) idx.push(base, (j + 1) % R0, j);
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hg.setIndex(idx);
  hg.computeVertexNormals();
  const hull = mesh(hg, white);
  hull.material.side = THREE.DoubleSide;
  group.add(hull);
  const band = mesh(new THREE.BoxGeometry(spec.W * 1.04, 0.16, L * 0.62), paint, 0, 0.42, -L * 0.12);
  group.add(band);
  // deck, cockpit, windshield, seats, outboard
  const deck = mesh(new THREE.BoxGeometry(spec.W * 0.9, 0.06, L * 0.55), new THREE.MeshStandardMaterial({ color: 0xb08d57, roughness: 0.8 }), 0, 0.6, -L * 0.15);
  group.add(deck);
  const ws = mesh(new THREE.BoxGeometry(spec.W * 0.8, 0.45, 0.05), SM.glass, 0, 0.95, L * 0.08);
  ws.rotation.x = -0.5;
  group.add(ws);
  const console = mesh(new THREE.BoxGeometry(0.6, 0.55, 0.5), white, 0.35, 0.9, L * 0.0);
  group.add(console);
  const seatM = new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 0.8 });
  group.add(mesh(new THREE.BoxGeometry(spec.W * 0.8, 0.3, 0.6), seatM, 0, 0.8, -L * 0.28));
  const motor = mesh(new THREE.BoxGeometry(0.45, 0.75, 0.55), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4, metalness: 0.3 }), 0, 0.75, -L / 2 - 0.2);
  group.add(motor);
  const driver = person(0xc68b5f, 0x1d4ed8);
  driver.position.set(0.35, 0.95, -0.55);
  group.add(driver);
  group.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), lights.head, 0, 0.85, L / 2 - 0.1));
  // wake foam
  const foamM = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
  const foamG = new THREE.PlaneGeometry(1, 1);
  foamG.rotateX(-Math.PI / 2);
  const foam = new THREE.InstancedMesh(foamG, foamM, 60);
  foam.frustumCulled = false;
  foam.renderOrder = 3;
  foam.userData.noFollow = true;
  const foamState = Array.from({ length: 60 }, () => ({ x: 0, y: -999, z: 0, age: 9, s: 1 }));
  let fi = 0, fT = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p3 = new THREE.Vector3();
  const animate = (st, dt) => {
    fT -= dt;
    if (fT <= 0 && Math.abs(st.speed) > 1.5 && st.onWater) {
      fT = 0.05;
      const f = foamState[fi++ % 60];
      f.x = st.sternX; f.z = st.sternZ; f.y = st.waterY + 0.14; f.age = 0; f.s = 0.8 + Math.abs(st.speed) * 0.05;
    }
    for (let i = 0; i < 60; i++) {
      const f = foamState[i];
      f.age += dt;
      const k = clamp(1 - f.age / 2.2, 0, 1);
      sc.setScalar(k > 0 ? f.s * (1 + f.age * 1.6) : 0.0001);
      p3.set(f.x, f.y, f.z);
      m4.compose(p3, q, sc);
      foam.setMatrixAt(i, m4);
    }
    foam.instanceMatrix.needsUpdate = true;
    foamM.opacity = 0.55;
  };
  return { group, body: hull, wheels: [], lights, paint, spec, cockpit: null, eye: new THREE.Vector3(0.35, 1.75, -0.4), animate, foam };
}

export function buildVehicle(key, opts = {}) {
  const spec = ALL_VEHICLES[key];
  const kind = spec.kind || 'car';
  if (kind === 'bike') return buildBike(spec, opts);
  if (kind === 'heli') return buildHeli(spec, opts);
  if (kind === 'boat') return buildBoat(spec, opts);
  return buildCar(key, opts);
}

// ---------------- physics ----------------
const up = new THREE.Vector3(0, 1, 0);
class Simple {
  constructor(spec) {
    this.spec = spec;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.w = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.speed = 0; this.rpm = 0; this.gear = 1; this.reverse = false; this.throttle = 0; this.brake = 0;
    this.brakeLight = false; this.impact = 0; this.upsideT = 0; this.tyreSlip = 0; this.wheels = [];
    this.cg = new THREE.Vector3();
  }
  origin(out = new THREE.Vector3()) { return out.copy(this.pos); }
  forward(out = new THREE.Vector3()) { return out.set(0, 0, 1).applyQuaternion(this.q); }
  up(out = new THREE.Vector3()) { return out.set(0, 1, 0).applyQuaternion(this.q); }
  heading() { return this.yaw; }
  setQ() { this.q.setFromEuler(new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ')); }
}

export class Heli extends Simple {
  constructor(spec) {
    super(spec);
    this.rotor = 0;
    this.rotorSpin = 0;
    this.yawRate = 0;
    this.onGround = true;
    this.alt = 0;
  }
  reset(x, groundY, z, heading) {
    this.pos.set(x, groundY + 0.05, z);
    this.vel.set(0, 0, 0);
    this.yaw = heading; this.pitch = 0; this.roll = 0;
    this.setQ();
  }
  step(dt, inp, world) {
    const fwdIn = clamp(inp.fwd ?? (inp.throttle - inp.brake), -1, 1);
    const yawIn = clamp(inp.steer, -1, 1);
    const lift = clamp((inp.up || 0) - (inp.down || 0), -1, 1);
    // rotor spools up as soon as you touch anything, then stays running
    if (Math.abs(fwdIn) + Math.abs(lift) + Math.abs(yawIn) > 0.05) this.armed = true;
    this.rotor = clamp(this.rotor + (this.armed ? dt * 0.75 : -dt * 0.2), 0, 1);
    this.rotorSpin = this.rotor * 38;
    this.rpm = this.rotor * 380;
    this.throttle = Math.max(0, lift) * 0.5 + 0.4 * this.rotor;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    // attitude
    const tPitch = this.onGround ? 0 : fwdIn * 0.3;
    const tRoll = this.onGround ? 0 : yawIn * clamp(0.1 + hs / 40, 0, 0.45);
    this.pitch += (tPitch - this.pitch) * Math.min(1, dt * 2.2);
    this.roll += (tRoll - this.roll) * Math.min(1, dt * 2.2);
    this.yawRate += (-yawIn * 1.25 * this.rotor - this.yawRate) * Math.min(1, dt * 3);
    if (!this.onGround || this.rotor > 0.6) this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    this.setQ();
    // forces
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const rx = -fz, rz = fx; // right-hand vector
    const thrust = G * this.rotor * (1 + lift * 0.8);
    let ay = thrust * Math.cos(this.pitch) * Math.cos(this.roll) - G;
    const fwdA = G * Math.tan(this.pitch) * this.rotor;
    const sideA = G * Math.tan(this.roll) * 0.7 * this.rotor;
    this.vel.x += (fx * fwdA + rx * sideA) * dt;
    this.vel.z += (fz * fwdA + rz * sideA) * dt;
    this.vel.y += ay * dt;
    // drag
    const dh = Math.exp(-dt * 0.32), dv = Math.exp(-dt * 0.75);
    this.vel.x *= dh; this.vel.z *= dh; this.vel.y *= dv;
    if (lift === 0 && !this.onGround) this.vel.y *= Math.exp(-dt * 2.5); // altitude hold feel
    // move with building side collisions
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    const topAt = (x, z) => world.groundOrRoof(x, z, this.pos.y + 0.5);
    const gNew = topAt(nx, nz);
    if (gNew > this.pos.y + 1.2) {
      // flying into a wall
      this.impact = Math.max(this.impact, hs * 0.5);
      this.vel.x *= -0.25; this.vel.z *= -0.25;
    } else {
      this.pos.x = nx; this.pos.z = nz;
    }
    this.pos.y += this.vel.y * dt;
    const g = topAt(this.pos.x, this.pos.z);
    this.alt = this.pos.y - g;
    if (this.pos.y <= g + 0.02) {
      if (this.vel.y < -6) this.impact = Math.max(this.impact, -this.vel.y * 0.6);
      this.pos.y = g;
      if (this.vel.y < 0) this.vel.y = 0;
      this.onGround = true;
      const fr = Math.exp(-dt * 4);
      this.vel.x *= fr; this.vel.z *= fr;
    } else this.onGround = this.alt < 0.15;
    if (this.pos.y > 900) { this.pos.y = 900; this.vel.y = Math.min(0, this.vel.y); }
    this.speed = this.vel.x * fx + this.vel.z * fz;
  }
}

export class Boat extends Simple {
  constructor(spec) {
    super(spec);
    this.t = 0;
    this.onWater = true;
    this.waterY = 0;
  }
  reset(x, y, z, heading) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.yaw = heading;
    this.pitch = this.roll = 0;
    this.v = 0;
    this.setQ();
  }
  step(dt, inp, world) {
    this.t += dt;
    const thr = clamp(inp.throttle - inp.brake, -1, 1);
    this.throttle = Math.abs(thr);
    this.reverse = this.v < -0.3;
    const acc = thr > 0 ? thr * 8 : thr * 3.5;
    this.v = (this.v || 0) + acc * dt;
    this.v -= (this.v * Math.abs(this.v) * 0.012 + this.v * 0.22) * dt;
    this.v = clamp(this.v, -6, 26);
    const turn = clamp(inp.steer, -1, 1) * (0.25 + Math.min(Math.abs(this.v), 12) / 12 * 0.75) * Math.sign(this.v || 1);
    this.yaw = wrapAngle(this.yaw - turn * dt * 0.9);
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    // keel: velocity slowly follows heading (a little drift in turns)
    const k = Math.min(1, dt * 2.2);
    this.vel.x += (fx * this.v - this.vel.x) * k;
    this.vel.z += (fz * this.v - this.vel.z) * k;
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    const bowX = nx + fx * this.spec.L * 0.45, bowZ = nz + fz * this.spec.L * 0.45;
    const lvl = world.waterLevelAt(bowX, bowZ);
    const here = world.waterLevelAt(nx, nz);
    if (lvl === null || here === null) {
      // ran aground / hit the shore
      this.impact = Math.max(this.impact, Math.abs(this.v) * 0.6);
      this.v *= -0.2;
      this.vel.multiplyScalar(-0.2);
    } else {
      this.pos.x = nx;
      this.pos.z = nz;
      this.waterY = here;
    }
    this.onWater = here !== null;
    const bob = Math.sin(this.t * 1.7 + this.pos.x * 0.15) * 0.05 + Math.sin(this.t * 2.3 + this.pos.z * 0.11) * 0.04;
    this.pos.y = this.waterY + 0.05 + bob;
    const tPitch = -clamp(this.v / 26, -0.05, 1) * 0.12 + (acc > 0 ? -0.03 * thr : 0);
    this.pitch += (tPitch - this.pitch) * Math.min(1, dt * 2);
    this.roll += (turn * 0.15 * Math.min(1, Math.abs(this.v) / 8) - this.roll) * Math.min(1, dt * 2);
    this.setQ();
    this.speed = this.v;
    this.rpm = this.spec.idle + Math.abs(thr) * (this.spec.redline - this.spec.idle) * (0.5 + 0.5 * Math.min(1, Math.abs(this.v) / 20));
    this.brakeLight = false;
  }
}

class Bike extends Vehicle {
  // car physics on a narrow virtual track, with an upright-keeping torque
  step(dt, inp, world) {
    super.step(dt, inp, world);
    const f = this.forward(new THREE.Vector3());
    const u = this.up(new THREE.Vector3());
    const align = new THREE.Vector3().crossVectors(u, up);
    const k = this.m * 60, c = this.m * 9;
    const torqueF = f.dot(align) * k - f.dot(this.w) * c;
    this.torque(dt, f.multiplyScalar(torqueF));
    this.upsideT = 0;
    // visual lean from lateral acceleration
    const latA = (this.speed * this.speed * Math.tan(Math.abs(this.steerAngle || 0))) / this.spec.wb * Math.sign(this.steerAngle || 0);
    this.lean = (this.lean || 0) + (clamp(Math.atan(latA / G), -0.7, 0.7) - (this.lean || 0)) * Math.min(1, dt * 6);
  }
}

export function makePhysics(key) {
  const spec = ALL_VEHICLES[key];
  const kind = spec.kind || 'car';
  if (kind === 'heli') return new Heli(spec);
  if (kind === 'boat') return new Boat(spec);
  if (kind === 'bike') return new Bike(spec);
  return new Vehicle(spec);
}
