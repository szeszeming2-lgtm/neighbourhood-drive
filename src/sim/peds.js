// Pedestrians on sidewalks. They always keep clear of the player's car (safe by design).
import * as THREE from 'three';
import { mulberry32, clamp } from '../util.js';

const SKIN = ['#f1c6a5', '#e0ac84', '#c68b5f', '#8d5a3b', '#5c3a24', '#f5d3b8'];
const SHIRT = ['#2f5d8a', '#c0392b', '#ecf0f1', '#27ae60', '#8e44ad', '#f39c12', '#34495e', '#d35400', '#16a085', '#7f8c8d', '#e84393', '#2d3436'];
const PANTS = ['#2c3e50', '#34495e', '#1e272e', '#5d4c3a', '#7f8c8d', '#2f3640', '#3d5a80'];
const HAIR = ['#1b1b1b', '#3b2416', '#6b4423', '#a67b5b', '#d9b26a', '#888'];

let GEO = null;
function geos() {
  if (GEO) return GEO;
  GEO = {
    torso: new THREE.CapsuleGeometry(0.16, 0.36, 4, 10),
    leg: new THREE.CapsuleGeometry(0.075, 0.68, 4, 8),
    arm: new THREE.CapsuleGeometry(0.052, 0.5, 4, 8),
    head: new THREE.SphereGeometry(0.11, 14, 10),
    hair: new THREE.SphereGeometry(0.118, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    shoe: new THREE.BoxGeometry(0.1, 0.07, 0.24),
  };
  GEO.leg.translate(0, -0.41, 0);
  GEO.arm.translate(0, -0.3, 0);
  GEO.shoe.translate(0, -0.82, 0.04);
  return GEO;
}
function person(r) {
  const G = geos();
  const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, transparent: true, opacity: 1 });
  const skin = mat(SKIN[Math.floor(r() * SKIN.length)]);
  const shirt = mat(SHIRT[Math.floor(r() * SHIRT.length)]);
  const pants = mat(PANTS[Math.floor(r() * PANTS.length)]);
  const hair = mat(HAIR[Math.floor(r() * HAIR.length)]);
  const shoe = mat('#222');
  const g = new THREE.Group();
  const scale = 0.92 + r() * 0.16;
  const root = new THREE.Group();
  root.scale.setScalar(scale);
  g.add(root);
  const torso = new THREE.Mesh(G.torso, shirt);
  torso.position.y = 1.2;
  root.add(torso);
  const head = new THREE.Mesh(G.head, skin);
  head.position.y = 1.6;
  const hr = new THREE.Mesh(G.hair, hair);
  hr.position.y = 1.615;
  hr.rotation.x = -0.25;
  root.add(head, hr);
  const legs = [], arms = [];
  for (const s of [1, -1]) {
    const hip = new THREE.Group();
    hip.position.set(s * 0.085, 0.92, 0);
    const leg = new THREE.Mesh(G.leg, pants);
    const sh = new THREE.Mesh(G.shoe, shoe);
    hip.add(leg, sh);
    root.add(hip);
    legs.push(hip);
    const sho = new THREE.Group();
    sho.position.set(s * 0.215, 1.43, 0);
    const arm = new THREE.Mesh(G.arm, shirt);
    sho.add(arm);
    const hand = new THREE.Mesh(G.head, skin);
    hand.scale.setScalar(0.38);
    hand.position.y = -0.62;
    sho.add(hand);
    root.add(sho);
    arms.push(sho);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { g, legs, arms, mats: [skin, shirt, pants, hair, shoe] };
}

export class Pedestrians {
  constructor(world, scene, max) {
    this.world = world;
    this.net = world.net;
    this.max = max;
    this.list = [];
    this.group = new THREE.Group();
    this.group.name = 'pedestrians';
    scene.add(this.group);
    this.rnd = mulberry32(777);
    this.t = 0;
    this.tmp = {};
  }
  setMax(n) { this.max = n; }
  sideRange(e, side) {
    const s0 = side > 0 ? e.curbA.R : e.curbA.L;
    const s1 = e.len - (side > 0 ? e.curbB.R : e.curbB.L);
    return [s0 + 0.5, s1 - 0.5];
  }
  offset(e) {
    return e.hw + e.verge + e.swW * 0.5;
  }
  spawn(px, pz) {
    const r = this.rnd;
    const cand = this.net.edges.filter((e) => {
      if (!(e.sw.l || e.sw.r) || e.len < 20) return false;
      const m = this.net.pointAt(e, e.len / 2);
      const d = Math.hypot(m[0] - px, m[1] - pz);
      return d > 25 && d < 170 && this.world.isLoadedAt(m[0], m[1]);
    });
    if (!cand.length) return;
    const e = cand[Math.floor(r() * cand.length)];
    const side = e.sw.r && (!e.sw.l || r() < 0.5) ? 1 : -1;
    const [a, b] = this.sideRange(e, side);
    if (b - a < 4) return;
    const p = person(r);
    this.group.add(p.g);
    this.list.push({ p, e, side, dir: r() < 0.5 ? 1 : -1, s: a + r() * (b - a), speed: 1.1 + r() * 0.5, phase: r() * 6, dodge: 0, x: 0, z: 0, fade: 1, pause: 0 });
  }
  remove(q) {
    this.group.remove(q.p.g);
    for (const m of q.p.mats) m.dispose();
    this.list.splice(this.list.indexOf(q), 1);
  }
  clear() {
    while (this.list.length) this.remove(this.list[0]);
  }
  // move onto the neighbouring sidewalk around the corner, or turn back
  corner(q) {
    const e = q.e;
    const atB = q.dir > 0;
    const en = atB ? e.endB : e.endA;
    const N = en.node;
    if (!N || N.ends.length < 3 || this.rnd() < 0.3) { q.dir = -q.dir; return; }
    // which side of the branch am I on? branch +perp = edge right at start, edge left at end
    const plus = en.atStart ? q.side > 0 : q.side < 0;
    const i = N.ends.indexOf(en);
    const d = N.ends.length;
    const nb = plus ? N.ends[(i + 1) % d] : N.ends[(i - 1 + d) % d];
    // neighbour side: we arrive on its -perp side if we went +, else its +perp side
    const nbPlus = !plus;
    const nside = nb.atStart ? (nbPlus ? 1 : -1) : nbPlus ? -1 : 1;
    if (!(nside > 0 ? nb.e.sw.r : nb.e.sw.l)) { q.dir = -q.dir; return; }
    const [a, b] = this.sideRange(nb.e, nside);
    if (b - a < 3) { q.dir = -q.dir; return; }
    q.e = nb.e;
    q.side = nside;
    q.dir = nb.atStart ? 1 : -1;
    q.s = nb.atStart ? a : b;
  }
  update(dt, player, night) {
    this.t -= dt;
    if (this.t <= 0) {
      this.t = 0.6;
      if (this.list.length < this.max) this.spawn(player.x, player.z);
      for (const q of [...this.list]) if (Math.hypot(q.x - player.x, q.z - player.z) > 210 || !this.world.isLoadedAt(q.x, q.z)) this.remove(q);
    }
    const W = this.world;
    const pfx = Math.sin(player.yaw), pfz = Math.cos(player.yaw);
    for (const q of this.list) {
      const e = q.e;
      // danger check: is the car close and heading toward me?
      const dx = q.x - player.x, dz = q.z - player.z;
      const dist = Math.hypot(dx, dz);
      const approaching = player.speed * (dx * pfx + dz * pfz) / Math.max(dist, 0.1);
      let stepAside = 0;
      if (!player.far && dist < 7 && (approaching > 0.8 || dist < 2.6)) stepAside = 1;
      q.dodge += ((stepAside ? 1.4 : 0) - q.dodge) * Math.min(1, dt * (stepAside ? 7 : 1.5));
      // ghost if the car is basically on top of me (never a collision)
      const overlap = !player.far && dist < 2.2 + player.W * 0.3;
      q.fade += ((overlap ? 0.18 : 1) - q.fade) * Math.min(1, dt * 10);
      for (const m of q.p.mats) m.opacity = q.fade;
      const walking = !stepAside && q.pause <= 0;
      if (q.pause > 0) q.pause -= dt;
      if (walking) {
        q.s += q.speed * q.dir * dt;
        const [a, b] = this.sideRange(e, q.side);
        if (q.s > b || q.s < a) {
          q.s = clamp(q.s, a, b);
          this.corner(q);
          if (this.rnd() < 0.2) q.pause = 1 + this.rnd() * 3;
        }
      }
      const f = this.net.frameAt(q.e, q.s, this.tmp);
      const off = (this.offset(q.e) + q.dodge * 0.9) * q.side;
      q.x = f.x - f.tz * off;
      q.z = f.z + f.tx * off;
      const y = W.surfaceAt(q.x, q.z, 1e6, this.tmp).h;
      const g = q.p.g;
      g.position.set(q.x, y, q.z);
      const yaw = Math.atan2(f.tx * q.dir, f.tz * q.dir);
      g.rotation.y = stepAside ? Math.atan2(player.x - q.x, player.z - q.z) : yaw;
      // walk cycle
      if (walking) q.phase += dt * q.speed * 5.2;
      const sw = walking ? Math.sin(q.phase) : 0;
      q.p.legs[0].rotation.x = sw * 0.5;
      q.p.legs[1].rotation.x = -sw * 0.5;
      q.p.arms[0].rotation.x = -sw * 0.4;
      q.p.arms[1].rotation.x = sw * 0.4;
      q.p.arms[0].rotation.z = stepAside ? 0.5 : 0.06;
      q.p.arms[1].rotation.z = stepAside ? -0.5 : -0.06;
    }
  }
}
