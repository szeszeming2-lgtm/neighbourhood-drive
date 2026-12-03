// Shop and office signs with their real names from OpenStreetMap, mounted on the wall of the building
// the business is in (above the ground floor, facing out), lit at night.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { facadeGlobals, hybridize } from './buildings.js';
import { pointInPoly, hashStr } from '../util.js';

const AMENITY = new Set(['restaurant', 'cafe', 'fast_food', 'bar', 'pub', 'bank', 'pharmacy', 'dentist', 'doctors', 'clinic', 'ice_cream',
  'veterinary', 'library', 'post_office', 'cinema', 'theatre', 'nightclub', 'childcare', 'kindergarten', 'bureau_de_change', 'car_rental', 'driving_school']);
const LABEL = {
  dentist: 'DENTIST', doctors: 'DOCTOR', doctor: 'DOCTOR', pharmacy: 'PHARMACY', chemist: 'PHARMACY', clinic: 'CLINIC', veterinary: 'VET',
  cafe: 'CAFÉ', restaurant: 'RESTAURANT', fast_food: 'TAKEAWAY', bar: 'BAR', pub: 'PUB', ice_cream: 'ICE CREAM', bank: 'BANK',
  post_office: 'POST OFFICE', library: 'LIBRARY', cinema: 'CINEMA', bakery: 'BAKERY', butcher: 'BUTCHER', hairdresser: 'HAIR SALON',
  beauty: 'BEAUTY', supermarket: 'SUPERMARKET', convenience: 'CONVENIENCE', laundry: 'LAUNDRY', dry_cleaning: 'DRY CLEANING',
  florist: 'FLORIST', optician: 'OPTICIAN', physiotherapist: 'PHYSIOTHERAPY', hotel: 'HOTEL', motel: 'MOTEL',
};

// What a node/building says about the business in it, or null.
export function signOf(tags) {
  if (!tags) return null;
  const kind = tags.healthcare || (AMENITY.has(tags.amenity) && tags.amenity) || tags.shop || tags.office || tags.craft ||
    (/^(hotel|motel|guest_house|hostel)$/.test(tags.tourism || '') && tags.tourism) || tags['nd:poi'] || null;
  if (!kind) return null;
  let text = (tags.name || tags.brand || '').trim();
  if (!text) text = LABEL[kind] || LABEL[tags['nd:poisub']] || '';
  if (!text) return null;
  const group = /dentist|doctor|pharmac|chemist|clinic|hospital|physio|optician|vet|health/.test(kind) ? 'health'
    : /restaurant|cafe|fast_food|bar|pub|ice_cream|bakery|food/.test(kind) ? 'food'
      : /bank|bureau/.test(kind) ? 'bank' : /hotel|motel|guest|hostel/.test(kind) ? 'hotel'
        : tags.office || tags.craft ? 'office' : 'shop';
  return { text: text.length > 28 ? text.slice(0, 27) + '…' : text, group };
}

const STYLES = {
  health: [['#f5f2ea', '#1c2b47'], ['#ffffff', '#0f6b5a'], ['#1c2b47', '#ffffff']],
  food: [['#2a1c16', '#f4e2c0'], ['#8f1d17', '#fff5e6'], ['#1d3a2a', '#f2e6c9'], ['#f3ead8', '#7a1f14']],
  bank: [['#0e3b7a', '#ffffff'], ['#f4f4f4', '#0e3b7a']],
  hotel: [['#151515', '#d9b46a'], ['#f2efe7', '#2b2b2b']],
  office: [['#2a2e35', '#e9ecf0'], ['#eceae4', '#2a2e35']],
  shop: [['#1f3b5c', '#ffffff'], ['#20452f', '#ffffff'], ['#f2f2f2', '#1d1d1d'], ['#5c1f2d', '#fff3e8'], ['#e8b923', '#1d1d1d'], ['#111111', '#ffffff']],
};
const ROW = 64, TEXW = 1024;

function drawSign(ctx, row, pw, s) {
  const pal = STYLES[s.group] || STYLES.shop;
  const [bg, fg] = pal[(hashStr(s.text) >>> 0) % pal.length];
  const y = row * ROW;
  ctx.fillStyle = bg;
  ctx.fillRect(0, y, pw, ROW);
  ctx.strokeStyle = fg;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 2;
  ctx.strokeRect(4, y + 4, pw - 8, ROW - 8);
  ctx.globalAlpha = 1;
  ctx.fillStyle = fg;
  const latin = /^[\x20-\x7eÀ-ɏ…]+$/.test(s.text);
  const label = latin ? s.text.toUpperCase() : s.text;
  let px = 40;
  ctx.font = `700 ${px}px "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
  const w = ctx.measureText(label).width;
  if (w > pw - 20) {
    px = Math.max(16, Math.floor((px * (pw - 20)) / w));
    ctx.font = `700 ${px}px "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pw / 2, y + ROW / 2 + 2);
}

let MAT_PROTO = null;
function signMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.5, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = facadeGlobals.uNight;
    sh.fragmentShader = 'uniform float uNight;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uNight * 0.9;');
    hybridize(sh);
  };
  m.customProgramCacheKey = () => 'sign-v2';
  return m;
}

// entries: [{ s: {text, group}, x, z, b (host building with ring/base/plan), own }]
// roadNear(x, z) -> { d, x, z } of the nearest street, used to put signs on walls that face one.
export function buildSigns(entries, roadNear) {
  if (!entries.length) return null;
  const list = entries.slice(0, 40);
  const canvas = document.createElement('canvas');
  canvas.width = TEXW;
  canvas.height = ROW * list.length;
  const ctx = canvas.getContext('2d');
  const pos = [], nor = [], uv = [], idx = [];
  const backs = [];
  const used = new Map(); // building id + edge -> [[from, to]]
  let row = 0;
  for (const E of list) {
    const b = E.b, ring = b.ring, P = b.plan;
    if (!ring || ring.length < 3 || b.base === undefined) continue;
    // wall: one that faces a street (shopfront), as close to the business as possible
    let best = null;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 2.6) continue;
      const dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
      let nx = dz, nz = -dx;
      const mx = a[0] + dx * L * 0.5, mz = a[1] + dz * L * 0.5;
      if (pointInPoly(mx + nx * 0.4, mz + nz * 0.4, ring)) { nx = -nx; nz = -nz; }
      const t = Math.max(0, Math.min(L, (E.x - a[0]) * dx + (E.z - a[1]) * dz));
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const dPoi = Math.hypot(E.x - px, E.z - pz);
      const r = roadNear ? roadNear(px, pz) : null;
      let facing = -1, dRoad = 60;
      if (r) {
        dRoad = r.d;
        facing = ((r.x - px) * nx + (r.z - pz) * nz) / (Math.hypot(r.x - px, r.z - pz) || 1);
      }
      let score = dPoi * 0.4 + dRoad - facing * 10 - Math.min(L, 10) * 0.2;
      if (facing < 0.2) score += 40; // back and side walls only if nothing faces a street
      if (E.own && P.front && P.front.i === i) score -= 20;
      if (!best || score < best.score) best = { i, a, L, dx, dz, t, nx, nz, score };
    }
    if (!best) continue;
    const { a, L, dx, dz, nx, nz } = best;
    // size and spot along the wall, avoiding signs already on it
    const h = 0.66;
    const w = Math.min(L - 1.0, Math.max(1.8, E.s.text.length * 0.34 + 0.9), 9);
    if (w < 1.5) continue;
    const key = b.id + ':' + best.i;
    const taken = used.get(key) || [];
    let t = Math.max(0.5 + w / 2, Math.min(L - 0.5 - w / 2, best.t));
    const clash = (tt) => taken.some(([f, g]) => tt + w / 2 > f - 0.3 && tt - w / 2 < g + 0.3);
    if (clash(t)) {
      let found = null;
      for (let k = 1; k < 40 && found === null; k++) for (const s of [1, -1]) {
        const tt = t + s * k * 0.5;
        if (tt - w / 2 >= 0.4 && tt + w / 2 <= L - 0.4 && !clash(tt)) { found = tt; break; }
      }
      if (found === null) continue;
      t = found;
    }
    taken.push([t - w / 2, t + w / 2]);
    used.set(key, taken);
    const fh = P.fh || 3.2, wallH = P.wallH || 3;
    let y = b.base + (P.levels > 1 ? Math.min(fh * 0.9, 3.6) : Math.max(2.3, wallH - 0.55));
    y = Math.min(y, b.base + wallH - h / 2 - 0.08);
    const cx = a[0] + dx * t + nx * 0.09, cz = a[1] + dz * t + nz * 0.09;
    // texture row
    const pw = Math.min(TEXW, Math.round((ROW * w) / h));
    drawSign(ctx, row, pw, E.s);
    const H = canvas.height;
    const v1 = 1 - (row * ROW + 1) / H, v0 = 1 - (row * ROW + ROW - 1) / H, u1 = (pw - 1) / TEXW;
    row++;
    // front quad, reading left-to-right for someone facing the wall
    const rx = nz, rz = -nx; // viewer's right when facing the wall (looking along -n)
    const base = pos.length / 3;
    const pt = (s, v) => pos.push(cx + rx * s * w * 0.5, y + v * h * 0.5, cz + rz * s * w * 0.5);
    pt(-1, -1); pt(1, -1); pt(1, 1); pt(-1, 1);
    for (let k = 0; k < 4; k++) nor.push(nx, 0, nz);
    uv.push(0.002, v0, u1, v0, u1, v1, 0.002, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    // backing box
    const box = new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.07);
    box.rotateY(Math.atan2(nx, nz));
    box.translate(cx - nx * 0.045, y, cz - nz * 0.045);
    backs.push(box);
  }
  if (!row) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData.tile = true;
  const group = new THREE.Group();
  group.name = 'signs';
  const front = new THREE.Mesh(g, signMaterial(tex));
  front.material.userData.tileMat = true;
  front.name = 'sign-faces';
  front.receiveShadow = true;
  front.userData.dataCat = 'real';
  group.add(front);
  if (!MAT_PROTO) {
    MAT_PROTO = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.7, metalness: 0.2 });
    MAT_PROTO.onBeforeCompile = hybridize;
    MAT_PROTO.customProgramCacheKey = () => 'signback-h1';
  }
  const bg = mergeGeometries(backs);
  bg.userData.tile = true;
  const back = new THREE.Mesh(bg, MAT_PROTO);
  back.name = 'sign-backs';
  back.castShadow = true;
  back.receiveShadow = true;
  back.userData.dataCat = 'real';
  group.add(back);
  backs.forEach((x) => x.dispose());
  group.userData.count = row;
  return group;
}
