// Rigid-body vehicle: raycast suspension, slip-based tyres, engine + automatic gearbox,
// aero drag, body/ground contacts and 2D obstacle collisions.
import * as THREE from 'three';
import { clamp } from '../util.js';

const G = 9.81;
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion();
const _m3 = new THREE.Matrix3();

export class Vehicle {
  constructor(spec) {
    this.spec = spec;
    this.m = spec.mass;
    const W = spec.W, H = spec.H * 0.75, L = spec.L;
    this.Ilocal = new THREE.Vector3((this.m / 12) * (H * H + L * L), (this.m / 12) * (W * W + L * L), (this.m / 12) * (W * W + H * H)).multiplyScalar(0.85);
    this.pos = new THREE.Vector3(); // centre of mass
    this.vel = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.w = new THREE.Vector3();
    const axF = spec.L / 2 - spec.frontOH, axR = axF - spec.wb;
    // engine in front: put the centre of gravity ahead of mid-wheelbase
    const cgZ = (axF + axR) / 2 + (spec.cgZ ?? 0.24);
    this.cg = new THREE.Vector3(0, spec.cgH, cgZ);
    const frontShare = (cgZ - axR) / (axF - axR);
    this.frontShare = frontShare;
    const sagF = (this.m * G * frontShare) / 2 / spec.susp.k, sagR = (this.m * G * (1 - frontShare)) / 2 / spec.susp.k;
    this.sag = (sagF + sagR) / 2;
    this.wheels = [];
    for (const [ax, front] of [[axF, true], [axR, false]])
      for (const s of [1, -1]) {
        const sag = front ? sagF : sagR;
        this.wheels.push({
          front, side: s, sag,
          mount: new THREE.Vector3((s * spec.track) / 2, spec.wheelR + spec.susp.rest - sag, ax),
          comp: sag, compPrev: sag, contact: false, spin: 0, spinVel: 0, steer: 0, slip: 0, Fz: 0, surf: 0,
          contactPoint: new THREE.Vector3(), driven: spec.drive === 'awd' || (spec.drive === 'fwd') === front,
        });
      }
    this.gear = 1;
    this.rpm = spec.idle;
    this.shiftT = 0;
    this.reverse = false;
    this.revTimer = 0;
    this.speed = 0;
    this.throttle = 0;
    this.brake = 0;
    this.impact = 0;
    this.airborne = 0;
    this.upsideT = 0;
    this.tmpS = {};
    this.brakeLight = false;
    this.maxBrake = this.m * G * 1.05;
  }
  origin(out = new THREE.Vector3()) {
    return out.copy(this.cg).applyQuaternion(this.q).negate().add(this.pos);
  }
  forward(out = new THREE.Vector3()) {
    return out.set(0, 0, 1).applyQuaternion(this.q);
  }
  up(out = new THREE.Vector3()) {
    return out.set(0, 1, 0).applyQuaternion(this.q);
  }
  heading() {
    const f = this.forward(_v);
    return Math.atan2(f.x, f.z);
  }
  reset(x, groundY, z, heading) {
    this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.pos.copy(this.cg).applyQuaternion(this.q).add(new THREE.Vector3(x, groundY + 0.05, z));
    this.vel.set(0, 0, 0);
    this.w.set(0, 0, 0);
    for (const wh of this.wheels) { wh.comp = wh.compPrev = wh.sag; wh.spinVel = 0; }
    this.gear = 1;
    this.reverse = false;
    this.rpm = this.spec.idle;
  }
  applyImpulseAt(J, point) {
    // J world impulse at world point
    this.vel.addScaledVector(J, 1 / this.m);
    const r = _v3.copy(point).sub(this.pos);
    const t = r.cross(J);
    this.w.add(this.invInertiaMul(t));
  }
  invInertiaMul(t) {
    // world inverse inertia * t
    _q.copy(this.q).invert();
    const tl = _v2.copy(t).applyQuaternion(_q);
    tl.set(tl.x / this.Ilocal.x, tl.y / this.Ilocal.y, tl.z / this.Ilocal.z);
    return tl.applyQuaternion(this.q);
  }
  torque(dt, t) {
    this.w.addScaledVector(this.invInertiaMul(t), dt);
  }

  engineTorque(rpm) {
    const s = this.spec, red = s.redline;
    const x = rpm / red;
    let k;
    if (x < 0.15) k = 0.5;
    else if (x < 0.35) k = 0.5 + ((x - 0.15) / 0.2) * 0.35;
    else if (x < 0.55) k = 0.85 + ((x - 0.35) / 0.2) * 0.15;
    else if (x < 0.8) k = 1 - ((x - 0.55) / 0.25) * 0.05;
    else k = 0.95 - ((x - 0.8) / 0.2) * 0.2;
    return k * s.torque;
  }

  // world: { surfaceAt(x,z,yRef,out), heightAt(x,z), collide(vehicle) }
  step(dt, input, world) {
    const s = this.spec;
    const fwd = this.forward(new THREE.Vector3());
    const up = this.up(new THREE.Vector3());
    const vF = this.vel.dot(fwd);
    this.speed = vF;
    // ----- gear / reverse logic (automatic) -----
    let thr = clamp(input.throttle, 0, 1), brk = clamp(input.brake, 0, 1);
    if (input.forceReverse !== undefined && input.forceReverse !== null) {
      if (input.forceReverse && !this.reverse && vF < 1) this.reverse = true;
      if (!input.forceReverse && this.reverse && vF > -1) this.reverse = false;
    } else {
      if (!this.reverse && vF < 0.6 && brk > 0.3 && thr < 0.05) {
        this.revTimer += dt;
        if (this.revTimer > 0.35) { this.reverse = true; this.revTimer = 0; }
      } else if (this.reverse && vF > -0.6 && thr > 0.3 && brk < 0.05) {
        this.revTimer += dt;
        if (this.revTimer > 0.2) { this.reverse = false; this.revTimer = 0; }
      } else this.revTimer = 0;
    }
    let drive = thr, brake = brk;
    if (this.reverse && input.forceReverse === undefined) { drive = brk; brake = thr; }
    else if (this.reverse) { drive = thr; brake = brk; }
    this.throttle = drive;
    this.brake = brake;
    const hand = input.handbrake ? 1 : 0;
    // ----- drivetrain -----
    const R = s.wheelR;
    let drivenSpeed = 0, nd = 0;
    for (const wh of this.wheels) if (wh.driven) { drivenSpeed += wh.spinVel * R; nd++; }
    drivenSpeed = nd ? drivenSpeed / nd : 0;
    const absV = Math.abs(vF);
    const k60 = 60 / (2 * Math.PI);
    const ratio = this.reverse ? 3.3 : s.gears[this.gear - 1];
    // engine speed follows the ground speed; wheelspin adds a little on top
    const groundRpm = (absV / R) * ratio * s.final * k60;
    const spinRpm = (Math.abs(drivenSpeed) / R) * ratio * s.final * k60;
    let rpm = groundRpm + clamp(spinRpm - groundRpm, 0, 1800);
    if (this.gear === 1 || this.reverse) rpm = Math.max(rpm, s.idle + drive * s.redline * 0.38);
    rpm = Math.max(rpm, s.idle);
    this.rpm += (Math.min(rpm, s.redline * 1.02) - this.rpm) * Math.min(1, dt * (this.shiftT > 0 ? 8 : 16));
    // automatic gearbox with hysteresis, decided on ground speed
    this.shiftCool = Math.max(0, (this.shiftCool || 0) - dt);
    if (this.shiftT > 0) this.shiftT -= dt;
    if (!this.reverse && this.shiftCool <= 0) {
      const upAt = s.redline * (0.45 + 0.45 * drive);
      if (groundRpm > upAt && this.gear < s.gears.length) {
        this.gear++;
        this.shiftT = 0.18;
        this.shiftCool = 0.7;
      } else if (this.gear > 1) {
        const lowerRpm = groundRpm * (s.gears[this.gear - 2] / s.gears[this.gear - 1]);
        const downAt = s.redline * (0.24 + 0.2 * drive);
        if (groundRpm < downAt && lowerRpm < upAt * 0.82) {
          this.gear--;
          this.shiftT = 0.12;
          this.shiftCool = 0.5;
        }
      }
    }
    if (this.reverse) this.gear = 1;
    let engT = this.engineTorque(this.rpm) * drive;
    if (this.rpm >= s.redline) engT = 0;
    if (this.shiftT > 0) engT *= 0.35;

    // engine braking
    if (drive < 0.05 && !this.reverse && absV > 1) engT -= 0.1 * s.torque * clamp(groundRpm / s.redline, 0, 1);
    const gRatio = this.reverse ? 3.3 : s.gears[this.gear - 1];
    let wheelForceTotal = (engT * gRatio * s.final * 0.86) / R;
    const maxF = (s.powerKW * 1000 * 0.92) / Math.max(absV, 3);
    wheelForceTotal = clamp(wheelForceTotal, -maxF, maxF);
    // traction control: never ask the driven tyres for more than they can grip
    // (off for the muscle car so it can spin its tyres)
    if (s.tc !== false && this.drivenGrip) wheelForceTotal = clamp(wheelForceTotal, -this.drivenGrip, this.drivenGrip);
    this.dbg = { engT: Math.round(engT), wft: Math.round(wheelForceTotal), grip: Math.round(this.drivenGrip || 0), maxF: Math.round(maxF) };
    if (this.reverse && absV > 9.5) wheelForceTotal *= clamp(1 - (absV - 9.5) / 1.5, 0, 1); // reverse limiter ~35 km/h
    if (this.reverse) wheelForceTotal = -wheelForceTotal;
    // ----- steering (speed sensitive + Ackermann) -----
    const steerIn = clamp(input.steer, -1, 1);
    const sf = 1 / (1 + absV / 14);
    const delta = steerIn * s.maxSteer * (0.35 + 0.65 * sf);
    this.steerAngle = delta;
    const wb = s.wb, tr = s.track;
    for (const wh of this.wheels) {
      if (!wh.front) { wh.steer = 0; continue; }
      if (Math.abs(delta) < 1e-4) { wh.steer = 0; continue; }
      const Rt = wb / Math.tan(Math.abs(delta));
      // turning right (delta>0) => centre on car's right (-x). inner wheel is the right one (side -1)
      const inner = (delta > 0 && wh.side < 0) || (delta < 0 && wh.side > 0);
      wh.steer = Math.sign(delta) * Math.atan(wb / (Rt + (inner ? -tr / 2 : tr / 2)));
    }
    // ----- per wheel forces -----
    const origin = this.origin(new THREE.Vector3());
    const F = new THREE.Vector3(0, -this.m * G, 0);
    const T = new THREE.Vector3();
    const mw = this.m / 4;
    const out = this.tmpS;
    let contacts = 0;
    const comp = [0, 0, 0, 0];
    const mountW = [];
    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      const mW = _v.copy(wh.mount).applyQuaternion(this.q).add(origin).clone();
      mountW.push(mW);
      // ray down along -up
      const dn = up.clone().negate();
      let g = world.surfaceAt(mW.x, mW.z, mW.y, out).h;
      let d = (mW.y - g) / Math.max(0.2, -dn.y);
      const px = mW.x + dn.x * d, pz = mW.z + dn.z * d;
      const ws = world.surfaceAt(px, pz, mW.y, out);
      g = ws.h;
      wh.surf = ws.kind;
      d = (mW.y - g) / Math.max(0.2, -dn.y);
      const len = d - R;
      const rest = s.susp.rest;
      if (len < rest) {
        wh.contact = true;
        contacts++;
        wh.comp = clamp(rest - len, 0, rest + 0.2);
        wh.contactPoint.set(px, g, pz);
      } else {
        wh.contact = false;
        wh.comp = 0;
      }
      comp[i] = wh.comp;
    }
    // anti-roll
    const arK = s.susp.k * 0.55;
    const arF = [(comp[0] - comp[1]) * arK, -(comp[0] - comp[1]) * arK, (comp[2] - comp[3]) * arK * 0.7, -(comp[2] - comp[3]) * arK * 0.7];
    let slipSum = 0, sideSlipMax = 0, drivenSatSum = 0, drivenGrip = 0;
    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      const mW = mountW[i];
      if (!wh.contact) {
        wh.compPrev = wh.comp;
        wh.Fz = 0;
        wh.slip = 0;
        // free wheel spin slowly decays / driven wheels spin up
        wh.spinVel *= 0.995;
        if (wh.driven) wh.spinVel += ((wheelForceTotal / (nd || 1)) * R * dt) / 1.5;
        wh.spin += wh.spinVel * dt;
        continue;
      }
      const cv = (wh.comp - wh.compPrev) / dt;
      wh.compPrev = wh.comp;
      let Fs = s.susp.k * wh.comp + s.susp.c * cv + arF[i];
      if (wh.comp > s.susp.travel) Fs += (wh.comp - s.susp.travel) * s.susp.k * 8;
      Fs = clamp(Fs, 0, this.m * G * 3);
      wh.Fz = Fs;
      // ground normal from terrain gradient
      const hx = world.heightAt(wh.contactPoint.x + 0.5, wh.contactPoint.z) - world.heightAt(wh.contactPoint.x - 0.5, wh.contactPoint.z);
      const hz = world.heightAt(wh.contactPoint.x, wh.contactPoint.z + 0.5) - world.heightAt(wh.contactPoint.x, wh.contactPoint.z - 0.5);
      const n = new THREE.Vector3(-hx, 1, -hz).normalize();
      // suspension force along chassis up at mount
      const fs = up.clone().multiplyScalar(Fs);
      F.add(fs);
      T.add(mW.clone().sub(this.pos).cross(fs));
      // tyre frame
      const fl = new THREE.Vector3(-Math.sin(wh.steer), 0, Math.cos(wh.steer)).applyQuaternion(this.q);
      const f = fl.addScaledVector(n, -fl.dot(n)).normalize();
      const sd = new THREE.Vector3().crossVectors(n, f).normalize(); // points to car's left
      const cp = wh.contactPoint;
      const r = cp.clone().sub(this.pos);
      const vc = this.vel.clone().add(this.w.clone().cross(r));
      const vLong = vc.dot(f), vLat = vc.dot(sd);
      const surfMu = wh.surf === 0 ? 0.78 : 1.0;
      const mu = 1.05 * surfMu * (world.wet ? 0.78 : 1);
      // longitudinal
      let Fx = 0;
      if (wh.driven) Fx += wheelForceTotal / (nd || 1);
      let bmax = brake * this.maxBrake * (wh.front ? 0.32 : 0.18);
      let handLock = false;
      if (!wh.front && hand) { bmax = Math.max(bmax, this.m * G * 0.35); handLock = true; }
      // auto-hold at standstill
      if (drive < 0.02 && absV < 0.25 && !hand) bmax = Math.max(bmax, this.m * G * 0.2);
      const stopF = (-vLong * mw) / dt;
      Fx += clamp(stopF - (wh.driven ? Fx : 0) * 0, -bmax, bmax);
      if (handLock && Math.abs(vLong) > 0.5) Fx = -Math.sign(vLong) * mu * Fs * 0.7;
      Fx += -Math.tanh(vLong * 3) * 0.013 * Fs;
      // lateral (magic-formula-like)
      const slip = Math.atan2(vLat, Math.max(Math.abs(vLong), 2.0));
      const muLat = mu * (handLock ? 0.42 : 1);
      let Fy = -muLat * Fs * Math.sin(1.55 * Math.atan(12 * slip));
      const lim = (Math.abs(vLat) * mw) / dt;
      Fy = clamp(Fy, -lim, lim);
      // friction circle
      const maxT = mu * Fs * 1.02;
      const tot = Math.hypot(Fx, Fy);
      let saturated = 0;
      if (tot > maxT) {
        const k = maxT / tot;
        saturated = 1 - k;
        Fx *= k;
        Fy *= k;
      }
      wh.slip = clamp(Math.abs(slip) * 4 + saturated * 2, 0, 1) * clamp(Math.hypot(vLong, vLat) / 4, 0, 1);
      if (wh.driven && Math.abs(Fx) > 0.5 * mu * Fs) drivenSatSum += saturated;
      if (wh.driven) drivenGrip += Math.sqrt(Math.max(0, (mu * Fs) ** 2 - Fy * Fy)) * 0.97;
      slipSum += wh.slip;
      sideSlipMax = Math.max(sideSlipMax, Math.abs(slip));
      const ft = f.multiplyScalar(Fx).add(sd.multiplyScalar(Fy));
      F.add(ft);
      // apply tyre force closer to CG height to tame body roll
      const rr = r.clone();
      rr.addScaledVector(up, 0.55 * up.dot(this.pos.clone().sub(cp)));
      T.add(rr.cross(ft));
      // wheel spin (visual + drivetrain rpm)
      let target = vLong / R;
      if (wh.driven && saturated > 0.05 && Math.abs(wheelForceTotal) > 0) target += Math.sign(wheelForceTotal) * saturated * 30;
      if (handLock) target = 0;
      wh.spinVel += (target - wh.spinVel) * Math.min(1, dt * 30);
      wh.spin += wh.spinVel * dt;
    }
    this.tyreSlip = slipSum / 4;
    this.drivenSat = drivenSatSum / Math.max(1, nd);
    this.drivenGrip = drivenGrip;
    this.sideSlip = sideSlipMax;
    this.airborne = contacts === 0 ? this.airborne + dt : 0;
    // aero
    const v2 = this.vel.lengthSq();
    if (v2 > 0.01) {
      const vl = Math.sqrt(v2);
      F.addScaledVector(this.vel, -0.5 * 1.225 * s.cd * vl);
      F.addScaledVector(up, -0.15 * v2);
    }
    // body-ground contacts (rollover / scraping)
    const hw = s.W * 0.46, hl = s.L * 0.47;
    const pts = [[hw, 0.25, hl], [-hw, 0.25, hl], [hw, 0.25, -hl], [-hw, 0.25, -hl], [hw, s.H * 0.95, hl * 0.4], [-hw, s.H * 0.95, hl * 0.4], [hw, s.H * 0.95, -hl * 0.4], [-hw, s.H * 0.95, -hl * 0.4], [0, s.H, 0]];
    for (const p of pts) {
      const wp = _v.set(p[0], p[1], p[2]).applyQuaternion(this.q).add(origin);
      const g = world.surfaceAt(wp.x, wp.z, wp.y + 0.3, out).h;
      const depth = g - wp.y;
      if (depth > 0) {
        const r = wp.clone().sub(this.pos);
        const vc = this.vel.clone().add(this.w.clone().cross(r));
        const fn = clamp(depth * 160000 - vc.y * 9000, 0, this.m * G * 6);
        const fc = new THREE.Vector3(-vc.x, 0, -vc.z).multiplyScalar(fn * 0.6 / Math.max(0.5, Math.hypot(vc.x, vc.z)));
        const ff = new THREE.Vector3(0, fn, 0).add(fc);
        F.add(ff);
        T.add(r.cross(ff));
        if (vc.y < -3) this.impact = Math.max(this.impact, -vc.y * 0.3);
      }
    }
    // integrate
    this.vel.addScaledVector(F, dt / this.m);
    // gyroscopic term
    _q.copy(this.q).invert();
    const wl = this.w.clone().applyQuaternion(_q);
    const Iw = new THREE.Vector3(wl.x * this.Ilocal.x, wl.y * this.Ilocal.y, wl.z * this.Ilocal.z);
    const gyro = wl.clone().cross(Iw).applyQuaternion(this.q);
    T.sub(gyro);
    this.torque(dt, T);
    this.w.multiplyScalar(1 - dt * (contacts ? 0.6 : 0.15));
    this.pos.addScaledVector(this.vel, dt);
    const wq = new THREE.Quaternion(this.w.x * dt * 0.5, this.w.y * dt * 0.5, this.w.z * dt * 0.5, 0).multiply(this.q);
    this.q.x += wq.x;
    this.q.y += wq.y;
    this.q.z += wq.z;
    this.q.w += wq.w;
    this.q.normalize();
    // obstacles
    world.collide(this, dt);
    // safety: never sink below terrain
    const o2 = this.origin(_v);
    const gh = world.surfaceAt(o2.x, o2.z, o2.y + 2, out).h;
    if (o2.y < gh - 1.5) {
      this.pos.y += gh - o2.y;
      if (this.vel.y < 0) this.vel.y = 0;
    }
    this.upsideT = up.y < 0.25 ? this.upsideT + dt : 0;
    this.brakeLight = brake > 0.05 || (hand && absV > 0.5);
    this.speed = this.vel.dot(fwd);
  }

  // Circle-based obstacle collision response. contacts: [{nx, nz, depth, px, pz, mass?}]
  resolveContact(nx, nz, depth, px, py, pz, other) {
    this.pos.x += nx * depth;
    this.pos.z += nz * depth;
    const n = new THREE.Vector3(nx, 0, nz);
    const p = new THREE.Vector3(px, py, pz);
    const r = p.clone().sub(this.pos);
    const vc = this.vel.clone().add(this.w.clone().cross(r));
    if (other) vc.sub(other);
    const vn = vc.dot(n);
    if (vn >= 0) return 0;
    const rn = r.clone().cross(n);
    const k = 1 / this.m + rn.dot(this.invInertiaMul(rn.clone()));
    const e = 0.18;
    const j = (-(1 + e) * vn) / k;
    const J = n.clone().multiplyScalar(j);
    // friction
    const vt = vc.clone().addScaledVector(n, -vn);
    vt.y = 0;
    const vtl = vt.length();
    if (vtl > 0.01) J.addScaledVector(vt.normalize(), -Math.min(j * 0.4, vtl * this.m * 0.3));
    this.applyImpulseAt(J, p);
    this.impact = Math.max(this.impact, -vn);
    return -vn;
  }
}
