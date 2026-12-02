// Traffic: AI cars following real lanes, obeying signals, stop signs and give-way rules.
import * as THREE from 'three';
import { buildCar, makeLightMats, VEHICLES } from '../vehicle/carmodels.js';
import { clamp, mulberry32, wrapAngle } from '../util.js';

const TYPES = ['sedan', 'hatch', 'suv', 'sedan', 'hatch', 'pickup', 'suv', 'van', 'sports', 'sedan', 'hatch', 'suv', 'van', 'bus'];
const COLOURS = ['#e9e9e9', '#151517', '#8c9096', '#b5b9bd', '#24365a', '#7c1b1b', '#2f5a3a', '#c7bfae', '#3c6491', '#5d5f62', '#f5f5f2', '#a32c22', '#d6cdbb', '#2b2f36', '#6e7f8f'];

export class Traffic {
  constructor(world, scene, max) {
    this.world = world;
    this.net = world.net;
    this.scene = scene;
    this.max = max;
    this.cars = [];
    this.rnd = mulberry32(12345);
    this.spawnT = 0;
    this.group = new THREE.Group();
    this.group.name = 'traffic';
    scene.add(this.group);
    this.headOn = 0;
    this.tmp = {};
  }
  setMax(n) {
    this.max = n;
  }
  carRoad(e) {
    return e.kind !== 'service' && !e.private && e.len > 8;
  }
  spawn(player) {
    const net = this.net, W = this.world, r = this.rnd;
    const cand = [];
    for (const e of net.edges) {
      if (!this.carRoad(e)) continue;
      const m = net.pointAt(e, e.len / 2);
      const d = Math.hypot(m[0] - player.x, m[1] - player.z);
      if (d < 60 || d > 280) continue;
      if (!W.isLoadedAt(m[0], m[1])) continue;
      cand.push(e);
    }
    if (!cand.length) return;
    for (let attempt = 0; attempt < 6; attempt++) {
      const e = cand[Math.floor(r() * cand.length)];
      const dir = e.oneway ? 1 : r() < 0.5 ? 1 : -1;
      const s0 = e.setA + 3, s1 = e.len - e.setB - 3;
      if (s1 <= s0) continue;
      const s = s0 + r() * (s1 - s0);
      const lanes = dir > 0 ? e.lanesF : e.lanesB || e.lanesF;
      const k = Math.floor(r() * lanes);
      const p = this.lanePos(e, dir, k, s, {});
      if (Math.hypot(p.x - player.x, p.z - player.z) < 55) continue;
      if (this.cars.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < 14)) continue;
      this.addCar(e, dir, k, s);
      return;
    }
  }
  addCar(e, dir, k, s) {
    const r = this.rnd;
    const type = TYPES[Math.floor(r() * TYPES.length)];
    const color = COLOURS[Math.floor(r() * COLOURS.length)];
    const lm = makeLightMats();
    const car = buildCar(type, { lowpoly: true, color, lightMats: lm, stripes: false });
    car.group.traverse((o) => { if (o.isMesh) o.castShadow = o === car.body; });
    this.group.add(car.group);
    const spec = VEHICLES[type];
    const c = {
      car, spec, e, dir, k, s, v: 0, vmax: e.speed * (0.82 + r() * 0.26), turn: null, next: null, x: 0, z: 0, y: 0, yaw: 0,
      wait: 0, stopped: false, passedStop: false, stun: 0, stuck: 0, blink: 0, accel: 0, lm, id: Math.floor(r() * 1e9), yawVis: null,
    };
    const p = this.lanePos(e, dir, k, s, {});
    c.x = p.x;
    c.z = p.z;
    c.v = c.vmax * 0.7;
    this.cars.push(c);
    return c;
  }
  removeCar(c) {
    this.group.remove(c.car.group);
    for (const m of Object.values(c.lm)) m.dispose();
    c.car.paint.dispose();
    this.cars.splice(this.cars.indexOf(c), 1);
  }
  clear() {
    while (this.cars.length) this.removeCar(this.cars[0]);
  }
  // lane centre position on edge at edge-coordinate s
  lanePos(e, dir, k, s, out) {
    const f = this.net.frameAt(e, s, this.tmp);
    const off = this.net.laneOffset(e, dir, Math.min(k, (dir > 0 ? e.lanesF : e.lanesB || e.lanesF) - 1));
    out.x = f.x - f.tz * off;
    out.z = f.z + f.tx * off;
    out.hx = f.tx * dir;
    out.hz = f.tz * dir;
    return out;
  }
  endInfo(c) {
    const e = c.e;
    const atB = c.dir > 0;
    const en = atB ? e.endB : e.endA;
    const N = en.node;
    const set = N.ends.length >= 3 ? (atB ? e.setB : e.setA) : 0;
    const rem = atB ? e.len - c.s : c.s;
    const ctrl = atB ? e.ctrlB : e.ctrlA;
    return { N, en, set, rem, ctrl };
  }
  chooseNext(c, N) {
    const r = this.rnd;
    const opts = [];
    for (const en of N.ends) {
      if (en.e === c.e && N.ends.length > 1) continue;
      const dir = en.atStart ? 1 : -1;
      if (en.e.oneway && dir < 0) continue;
      if (!this.carRoad(en.e) && N.ends.length > 1) continue;
      const deadEnd = (dir > 0 ? en.e.b : en.e.a).ends.length === 1;
      const w = (1 + en.e.rank * 0.25) * (deadEnd ? 0.25 : 1);
      opts.push({ e: en.e, dir, w, en });
    }
    if (!opts.length) return { e: c.e, dir: -c.dir, uturn: true };
    let tot = opts.reduce((s, o) => s + o.w, 0), x = r() * tot;
    for (const o of opts) { x -= o.w; if (x <= 0) return o; }
    return opts[opts.length - 1];
  }
  startTurn(c) {
    const net = this.net;
    const { N, set } = this.endInfo(c);
    const nx = c.next;
    const p0 = this.lanePos(c.e, c.dir, c.k, c.dir > 0 ? c.e.len - set : set, {});
    let sStart;
    if (nx.uturn) sStart = c.dir > 0 ? c.e.len - set - 1 : set + 1;
    else {
      const ns = nx.e.ends === undefined ? 0 : 0;
      void ns;
      const nN = nx.dir > 0 ? nx.e.a : nx.e.b;
      const nset = nN.ends.length >= 3 ? (nx.dir > 0 ? nx.e.setA : nx.e.setB) : 0;
      sStart = nx.dir > 0 ? nset : nx.e.len - nset;
    }
    const lanes = nx.dir > 0 ? nx.e.lanesF : nx.e.lanesB || nx.e.lanesF;
    const nk = Math.min(c.k, lanes - 1);
    const p2 = this.lanePos(nx.e, nx.dir, nk, sStart, {});
    // control point: intersection of the two tangent lines
    let p1x, p1z;
    const d0x = p0.hx, d0z = p0.hz, d2x = p2.hx, d2z = p2.hz;
    const den = d0x * d2z - d0z * d2x;
    const turnAng = Math.abs(wrapAngle(Math.atan2(d2x, d2z) - Math.atan2(d0x, d0z)));
    if (Math.abs(den) > 0.15) {
      const t = ((p2.x - p0.x) * d2z - (p2.z - p0.z) * d2x) / den;
      p1x = p0.x + d0x * t;
      p1z = p0.z + d0z * t;
      const far = Math.hypot(p1x - p0.x, p1z - p0.z) > 40 || t < 0;
      if (far) { p1x = (p0.x + p2.x) / 2; p1z = (p0.z + p2.z) / 2; }
    } else if (nx.uturn || turnAng > 2.5) {
      p1x = N.x + d0x * 8;
      p1z = N.z + d0z * 8;
    } else {
      p1x = (p0.x + p2.x) / 2;
      p1z = (p0.z + p2.z) / 2;
    }
    const curve = [p0.x, p0.z, p1x, p1z, p2.x, p2.z];
    let len = 0, px = p0.x, pz = p0.z;
    for (let i = 1; i <= 10; i++) {
      const q = bez(curve, i / 10);
      len += Math.hypot(q[0] - px, q[1] - pz);
      px = q[0];
      pz = q[1];
    }
    c.turn = { curve, len: Math.max(len, 0.5), t: 0, node: N, ang: turnAng };
    c.nextK = nk;
    c.sStart = sStart;
  }
  // gap to nearest obstacle ahead (cars + player). returns {gap, v}
  leader(c, player) {
    let best = 60, bv = 0;
    const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw);
    const test = (ox, oz, ov, olen) => {
      const dx = ox - c.x, dz = oz - c.z;
      const along = dx * hx + dz * hz;
      if (along <= 0 || along > 60) return;
      const lat = Math.abs(dx * hz - dz * hx);
      if (lat > 2.1 + along * 0.02) return;
      const g = along - (c.spec.L + olen) / 2;
      if (g < best) { best = g; bv = ov; }
    };
    for (const o of this.cars) {
      if (o === c) continue;
      if (Math.abs(o.x - c.x) > 60 || Math.abs(o.z - c.z) > 60) continue;
      test(o.x, o.z, o.v, o.spec.L);
    }
    if (player && !player.far) test(player.x, player.z, Math.max(0, player.speed), player.L);
    return { gap: best, v: bv };
  }
  junctionBusy(c, N, player) {
    const R = 14;
    for (const o of this.cars) {
      if (o === c || !o.turn || o.turn.node !== N) continue;
      return true;
    }
    if (player && !player.far && Math.hypot(player.x - N.x, player.z - N.z) < R && Math.abs(player.speed) > 0.5) return true;
    return false;
  }
  update(dt, player, time, night) {
    const net = this.net;
    // spawn / despawn
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 0.35;
      if (this.cars.length < this.max) this.spawn(player);
      for (const c of [...this.cars]) {
        const d = Math.hypot(c.x - player.x, c.z - player.z);
        if (d > 330 || c.stuck > 40 || !this.world.isLoadedAt(c.x, c.z) || this.cars.length > this.max + 2) this.removeCar(c);
      }
    }
    const dyn = [];
    for (const c of this.cars) {
      if (c.stun > 0) {
        c.stun -= dt;
        c.v = Math.max(0, c.v - 8 * dt);
      }
      // ----- decide target speed -----
      let vT = c.vmax;
      let stopDist = Infinity;
      if (!c.turn) {
        const info = this.endInfo(c);
        const distToLine = info.rem - info.set - 1.5;
        if (!c.next && info.rem < 45) {
          c.next = this.chooseNext(c, info.N);
          const out = Math.atan2(c.next.en ? c.next.en.u[0] : 0, c.next.en ? c.next.en.u[1] : 1);
          const inn = Math.atan2(-(c.dir > 0 ? c.e.endB : c.e.endA).u[0], -(c.dir > 0 ? c.e.endB : c.e.endA).u[1]);
          const turn = c.next.uturn ? 3 : wrapAngle(out - inn);
          c.signalDir = Math.abs(turn) > 0.5 ? Math.sign(turn) : 0;
          c.turnAngle = Math.abs(turn);
        }
        if (c.next && info.N.ends.length >= 3) {
          const ta = c.turnAngle || 0;
          const turnV = ta < 0.35 ? c.vmax : clamp(10 - ta * 4, 3.5, 9);
          const brakeD = Math.max(0, info.rem - info.set);
          vT = Math.min(vT, Math.sqrt(turnV * turnV + 2 * 2.2 * brakeD));
          const ctrl = info.ctrl;
          if (ctrl && ctrl.signal) {
            const st = net.signalState(info.N, ctrl.group, time);
            if (st === 'R' || (st === 'Y' && distToLine > (c.v * c.v) / (2 * 3.5))) stopDist = Math.min(stopDist, distToLine);
          } else if (ctrl && ctrl.stop && !c.passedStop) {
            stopDist = Math.min(stopDist, distToLine);
            if (distToLine < 1.2 && c.v < 0.4) {
              c.wait += dt;
              if (c.wait > 1.2 && !this.junctionBusy(c, info.N, player)) { c.passedStop = true; c.wait = 0; }
            }
          } else if (ctrl && ctrl.giveWay && !c.passedStop) {
            if (this.junctionBusy(c, info.N, player)) {
              stopDist = Math.min(stopDist, distToLine);
              c.wait += dt;
              if (c.wait > 6) { c.passedStop = true; c.wait = 0; }
            } else if (distToLine < 3) c.passedStop = true;
          }
        } else if (c.next && info.N.ends.length === 1) {
          vT = Math.min(vT, Math.sqrt(9 + 2 * 2 * Math.max(0, info.rem - 3)));
        }
      } else {
        vT = Math.min(vT, clamp(10 - c.turn.ang * 4, 3.5, c.vmax));
      }
      // ----- IDM -----
      const L = this.leader(c, player);
      let gap = Math.min(L.gap, stopDist);
      const lv = stopDist < L.gap ? 0 : L.v;
      const a0 = 2.0, b = 3.0, s0 = 2.2, Th = 1.3;
      const dv = c.v - lv;
      const sStar = s0 + Math.max(0, c.v * Th + (c.v * dv) / (2 * Math.sqrt(a0 * b)));
      let acc = a0 * (1 - Math.pow(c.v / Math.max(vT, 0.1), 4) - Math.pow(sStar / Math.max(gap, 0.1), 2));
      acc = clamp(acc, -8, a0);
      if (gap < 0.3) { acc = -10; }
      c.accel = acc;
      c.v = clamp(c.v + acc * dt, 0, 40);
      if (c.v < 0.1 && stopDist === Infinity && L.gap > 10) c.stuck += dt;
      else c.stuck = 0;
      // ----- advance -----
      let move = c.v * dt;
      if (c.turn) {
        c.turn.t += move / c.turn.len;
        if (c.turn.t >= 1) {
          const nx = c.next;
          c.e = nx.e;
          c.dir = nx.dir;
          c.k = c.nextK;
          c.s = c.sStart;
          c.turn = null;
          c.next = null;
          c.passedStop = false;
          c.wait = 0;
          c.signalDir = 0;
          c.vmax = c.e.speed * (0.82 + this.rnd() * 0.26);
        } else {
          const q = bez(c.turn.curve, c.turn.t);
          const q2 = bez(c.turn.curve, Math.min(1, c.turn.t + 0.05));
          c.x = q[0];
          c.z = q[1];
          if (Math.hypot(q2[0] - q[0], q2[1] - q[1]) > 1e-3) c.yaw = Math.atan2(q2[0] - q[0], q2[1] - q[1]);
        }
      }
      if (!c.turn) {
        c.s += move * c.dir;
        const info = this.endInfo(c);
        if (info.rem <= info.set + 0.01 || c.s < 0 || c.s > c.e.len) {
          if (!c.next) c.next = this.chooseNext(c, info.N);
          c.s = clamp(c.s, 0, c.e.len);
          this.startTurn(c);
        } else {
          const p = this.lanePos(c.e, c.dir, c.k, c.s, {});
          c.x = p.x;
          c.z = p.z;
          c.yaw = Math.atan2(p.hx, p.hz);
        }
      }
      // ----- visuals -----
      const W = this.world;
      const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw);
      const half = c.spec.wb / 2;
      const yF = W.surfaceAt(c.x + hx * half, c.z + hz * half, 1e6, this.tmp).h;
      const yR = W.surfaceAt(c.x - hx * half, c.z - hz * half, 1e6, this.tmp).h;
      c.y = (yF + yR) / 2;
      if (c.yawVis === null) c.yawVis = c.yaw;
      c.yawVis += wrapAngle(c.yaw - c.yawVis) * Math.min(1, dt * 10);
      const g = c.car.group;
      g.position.set(c.x, c.y, c.z);
      g.rotation.set(-Math.atan2(yF - yR, c.spec.wb), c.yawVis, 0, 'YXZ');
      for (const w of c.car.wheels) w.spin.rotation.x += (c.v / c.spec.wheelR) * dt;
      // lights
      const braking = c.accel < -0.6 || (c.v < 0.2 && stopDist < 6);
      c.lm.tail.emissiveIntensity = (braking ? 3.5 : 0.25) + night * 1.2;
      c.lm.head.emissiveIntensity = 0.2 + night * 4;
      c.blink += dt;
      const on = Math.floor(c.blink * 2.6) % 2 === 0;
      // signalDir > 0 = left turn (yaw increases), < 0 = right turn
      c.lm.indL.emissiveIntensity = c.signalDir > 0 && on ? 4 : 0;
      c.lm.indR.emissiveIntensity = c.signalDir < 0 && on ? 4 : 0;
      // dynamic colliders (two circles)
      const r = c.spec.W * 0.5;
      for (const o of [c.spec.L * 0.25, -c.spec.L * 0.25]) {
        dyn.push({ x: c.x + hx * o, z: c.z + hz * o, r, vx: hx * c.v, vz: hz * c.v, onHit: (imp) => { if (imp > 0.5) { c.stun = 2.5; c.v *= 0.3; } } });
      }
    }
    this.world.dynamic = dyn;
  }
  // nearest car headlight positions (for night glow)
  headlightCars(px, pz, n) {
    return this.cars.map((c) => [Math.hypot(c.x - px, c.z - pz), c]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
  }
}
function bez(c, t) {
  const u = 1 - t;
  return [u * u * c[0] + 2 * u * t * c[2] + t * t * c[4], u * u * c[1] + 2 * u * t * c[3] + t * t * c[5]];
}
