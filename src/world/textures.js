// Procedural canvas textures (no image downloads needed).
import * as THREE from 'three';
import { makeNoise2, fbm, mulberry32 } from '../util.js';

const cache = new Map();
let maxAniso = 4;
export function setMaxAnisotropy(a) {
  maxAniso = a;
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
function toTex(c, { srgb = true, repeat = true, mips = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}
// Fill pixels via callback(x, y) -> [r,g,b]
function fillPixels(c, fn) {
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(c.width, c.height);
  const d = img.data;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * c.width + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a;
    }
  ctx.putImageData(img, 0, 0);
  return ctx;
}
// Draw with wrap-around so the texture tiles.
function wrapDraw(ctx, size, x, y, draw) {
  for (const dx of [-size, 0, size])
    for (const dy of [-size, 0, size]) {
      ctx.save();
      ctx.translate(x + dx, y + dy);
      draw(ctx);
      ctx.restore();
    }
}

export const asphaltTex = () =>
  cached('asphalt', () => {
    const S = 512, c = canvas(S);
    const n1 = makeNoise2(11, 16), n2 = makeNoise2(12, 64), n3 = makeNoise2(13, 128);
    const ctx = fillPixels(c, (x, y) => {
      const u = x / S, v = y / S;
      const big = fbm(n1, u * 16, v * 16, 3);
      const mid = n2(u * 64, v * 64);
      const fine = n3(u * 128, v * 128);
      const speck = Math.random();
      let g = 96 + (big - 0.5) * 30 + (mid - 0.5) * 20 + (fine - 0.5) * 16;
      if (speck > 0.985) g += 38 * Math.random();
      else if (speck < 0.02) g -= 18;
      return [g, g, g * 1.02 + 1];
    });
    // cracks / tar seams
    const r = mulberry32(5);
    ctx.strokeStyle = 'rgba(40,40,42,0.28)';
    ctx.lineWidth = 1.2;
    for (let k = 0; k < 7; k++) {
      const x = r() * S, y = r() * S;
      wrapDraw(ctx, S, x, y, (g) => {
        g.beginPath();
        g.moveTo(0, 0);
        let px = 0, py = 0;
        for (let i = 0; i < 9; i++) {
          px += (r() - 0.5) * 40;
          py += (r() - 0.5) * 40;
          g.lineTo(px, py);
        }
        g.stroke();
      });
    }
    return toTex(c);
  });

export const concreteTex = () =>
  cached('concrete', () => {
    const S = 256, c = canvas(S);
    const n1 = makeNoise2(21, 8), n2 = makeNoise2(22, 64);
    const ctx = fillPixels(c, (x, y) => {
      const u = x / S, v = y / S;
      let g = 178 + (fbm(n1, u * 8, v * 8, 3) - 0.5) * 22 + (n2(u * 64, v * 64) - 0.5) * 14 + (Math.random() - 0.5) * 10;
      return [g, g * 0.985, g * 0.95];
    });
    // slab joints on the border (texture = one 1.5 m slab)
    ctx.fillStyle = 'rgba(70,68,64,0.75)';
    ctx.fillRect(0, 0, S, 2);
    ctx.fillRect(0, 0, 2, S);
    return toTex(c);
  });

export const grassTex = () =>
  cached('grass', () => {
    const S = 512, c = canvas(S);
    const n1 = makeNoise2(31, 8), n2 = makeNoise2(32, 32), n3 = makeNoise2(33, 128);
    const ctx = fillPixels(c, (x, y) => {
      const u = x / S, v = y / S;
      const a = fbm(n1, u * 8, v * 8, 3), b = n2(u * 32, v * 32), f = n3(u * 128, v * 128);
      const t = a * 0.6 + b * 0.25 + f * 0.15;
      return [52 + t * 40 + Math.random() * 10, 92 + t * 55 + Math.random() * 14, 30 + t * 20];
    });
    const r = mulberry32(9);
    for (let i = 0; i < 9000; i++) {
      const x = r() * S, y = r() * S, l = 3 + r() * 6, ang = -Math.PI / 2 + (r() - 0.5) * 1.2;
      const light = r();
      ctx.strokeStyle = light > 0.5 ? `rgba(${120 + r() * 50},${170 + r() * 50},${60 + r() * 30},0.35)` : `rgba(20,${50 + r() * 30},15,0.35)`;
      ctx.lineWidth = 1;
      wrapDraw(ctx, S, x, y, (g) => {
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(Math.cos(ang) * l, Math.sin(ang) * l);
        g.stroke();
      });
    }
    return toTex(c);
  });

export const dirtTex = () =>
  cached('dirt', () => {
    const S = 256, c = canvas(S);
    const n1 = makeNoise2(41, 8), n2 = makeNoise2(42, 64);
    fillPixels(c, (x, y) => {
      const u = x / S, v = y / S;
      const t = fbm(n1, u * 8, v * 8, 4) * 0.7 + n2(u * 64, v * 64) * 0.3;
      const s = Math.random() > 0.97 ? 25 : 0;
      return [96 + t * 50 + s, 78 + t * 40 + s, 54 + t * 28 + s];
    });
    return toTex(c);
  });

export const shingleTex = () =>
  cached('shingle', () => {
    const S = 256, c = canvas(S);
    const ctx = c.getContext('2d');
    const r = mulberry32(51);
    const rows = 16, rh = S / rows;
    for (let row = 0; row < rows; row++) {
      const off = (row % 2) * 8;
      for (let x = -16; x < S + 16; x += 16) {
        const g = 150 + r() * 70;
        ctx.fillStyle = `rgb(${g},${g},${g})`;
        ctx.fillRect(x + off, row * rh, 15, rh - 1);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(x + off, row * rh + rh - 3, 15, 3);
      }
    }
    // grain
    const img = ctx.getImageData(0, 0, S, S);
    for (let i = 0; i < img.data.length; i += 4) {
      const k = (Math.random() - 0.5) * 30;
      img.data[i] += k;
      img.data[i + 1] += k;
      img.data[i + 2] += k;
    }
    ctx.putImageData(img, 0, 0);
    return toTex(c);
  });

export const flatRoofTex = () =>
  cached('flatroof', () => {
    const S = 256, c = canvas(S);
    const n1 = makeNoise2(61, 8);
    fillPixels(c, (x, y) => {
      const t = fbm(n1, (x / S) * 8, (y / S) * 8, 3);
      const g = 150 + t * 40 + (Math.random() - 0.5) * 40;
      return [g, g, g * 0.98];
    });
    return toTex(c);
  });

export const barkTex = () =>
  cached('bark', () => {
    const S = 128, c = canvas(S);
    const n = makeNoise2(71, 16);
    fillPixels(c, (x, y) => {
      const t = n((x / S) * 16, (y / S) * 3);
      const ridge = Math.abs(Math.sin((x / S) * Math.PI * 10 + t * 4));
      const g = 55 + ridge * 45 + t * 25;
      return [g * 1.05, g * 0.85, g * 0.65];
    });
    return toTex(c);
  });

// Speckled leaf texture for blob canopies (greyscale, tinted by vertex/instance colour).
export const canopyTex = () =>
  cached('canopy', () => {
    const S = 256, c = canvas(S);
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgb(120,120,120)';
    ctx.fillRect(0, 0, S, S);
    const r = mulberry32(81);
    for (let i = 0; i < 5200; i++) {
      const x = r() * S, y = r() * S, s = 2 + r() * 4, g = 80 + r() * 160;
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      wrapDraw(ctx, S, x, y, (q) => {
        q.rotate(r() * Math.PI);
        q.beginPath();
        q.ellipse(0, 0, s, s * 0.55, 0, 0, Math.PI * 2);
        q.fill();
      });
    }
    return toTex(c);
  });

// Alpha leaf cluster for leaf cards.
export const leafCardTex = () =>
  cached('leafcard', () => {
    const S = 256, c = canvas(S);
    const ctx = c.getContext('2d');
    const r = mulberry32(91);
    for (let i = 0; i < 260; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * S * 0.42;
      const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
      const s = 7 + r() * 9, g = 90 + r() * 165;
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(r() * Math.PI * 2);
      ctx.beginPath();
      ctx.ellipse(0, 0, s, s * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const t = toTex(c, { repeat: false });
    return t;
  });

export const waterNormalTex = () =>
  cached('waternormal', () => {
    const S = 256, c = canvas(S);
    const n = makeNoise2(101, 32), m = makeNoise2(102, 64);
    const h = (x, y) => fbm(n, (x / S) * 32, (y / S) * 32, 3) * 0.7 + m((x / S) * 64, (y / S) * 64) * 0.3;
    fillPixels(c, (x, y) => {
      const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1);
      return [128 - dx * 300, 128 - dy * 300, 255];
    });
    return toTex(c, { srgb: false });
  });

// ---------- signs ----------
export function stopSignTex() {
  return cached('stop', () => {
    const S = 128, c = canvas(S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    const oct = (r, col) => {
      g.fillStyle = col;
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        g.lineTo(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r);
      }
      g.fill();
    };
    oct(63, '#fff');
    oct(58, '#c8102e');
    g.fillStyle = '#fff';
    g.font = 'bold 34px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('STOP', S / 2, S / 2 + 2);
    return toTex(c, { repeat: false });
  });
}
export function yieldSignTex(usStyle) {
  return cached('yield' + usStyle, () => {
    const S = 128, c = canvas(S), g = c.getContext('2d');
    const tri = (inset, col) => {
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(inset * 1.2, inset);
      g.lineTo(S - inset * 1.2, inset);
      g.lineTo(S / 2, S - inset * 1.3);
      g.fill();
    };
    tri(4, '#c8102e');
    tri(20, '#fff');
    if (usStyle) {
      g.fillStyle = '#c8102e';
      g.font = 'bold 17px Arial';
      g.textAlign = 'center';
      g.fillText('YIELD', S / 2, 52);
    }
    return toTex(c, { repeat: false });
  });
}
export function speedSignTex(value, usStyle, unit) {
  return cached(`speed${value}${usStyle}`, () => {
    const W = 128, H = usStyle ? 160 : 128;
    const c = canvas(W, H), g = c.getContext('2d');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (usStyle) {
      g.fillStyle = '#111';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff';
      g.fillRect(5, 5, W - 10, H - 10);
      g.fillStyle = '#111';
      g.font = 'bold 20px Arial';
      g.fillText('SPEED', W / 2, 30);
      g.fillText('LIMIT', W / 2, 54);
      g.font = 'bold 62px Arial';
      g.fillText(String(value), W / 2, 108);
    } else {
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(W / 2, H / 2, 62, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#c8102e';
      g.lineWidth = 14;
      g.beginPath();
      g.arc(W / 2, H / 2, 54, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = '#111';
      g.font = `bold ${value >= 100 ? 40 : 50}px Arial`;
      g.fillText(String(value), W / 2, H / 2 + 3);
    }
    return toTex(c, { repeat: false });
  });
}
export function streetNameTex(name, usStyle) {
  const key = 'name:' + name + usStyle;
  return cached(key, () => {
    const W = 512, H = 96, c = canvas(W, H), g = c.getContext('2d');
    g.fillStyle = usStyle ? '#0b6b3a' : '#f4f4f0';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = usStyle ? '#fff' : '#111';
    g.lineWidth = 5;
    g.strokeRect(6, 6, W - 12, H - 12);
    g.fillStyle = usStyle ? '#fff' : '#111';
    let fs = 56;
    g.font = `bold ${fs}px Arial, sans-serif`;
    while (g.measureText(name).width > W - 40 && fs > 20) {
      fs -= 2;
      g.font = `bold ${fs}px Arial, sans-serif`;
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name, W / 2, H / 2 + 3);
    return toTex(c, { repeat: false });
  });
}
export function plateTex() {
  return cached('plate', () => {
    const c = canvas(256, 64), g = c.getContext('2d');
    g.fillStyle = '#f3f3ef';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#333';
    g.lineWidth = 4;
    g.strokeRect(3, 3, 250, 58);
    g.fillStyle = '#1b2b5a';
    g.font = 'bold 40px Arial';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('SIM 0001', 128, 34);
    return toTex(c, { repeat: false });
  });
}
// Radial glow (light pools / headlight flares)
export function glowTex() {
  return cached('glow', () => {
    const S = 128, c = canvas(S), g = c.getContext('2d');
    const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
    return toTex(c, { repeat: false });
  });
}
