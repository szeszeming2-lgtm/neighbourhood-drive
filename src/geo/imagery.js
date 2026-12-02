// Real aerial imagery (Esri World Imagery) stitched into one canvas per 500 m world tile.
// Used to colour the ground and roofs, and to find where real trees are.
import * as THREE from 'three';

const URL_TPL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const IMAGERY_CREDIT = 'Imagery © Esri, Maxar, Earthstar Geographics';
const DEG = Math.PI / 180;
const imgCache = new Map();

function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const s = Math.sin(lat * DEG);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}
function tileLatLon(x, y, z) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / DEG;
  return [lat, lon];
}
function loadImg(url, signal) {
  if (imgCache.has(url)) return imgCache.get(url);
  const p = (async () => {
    const r = await fetch(url, { signal, mode: 'cors' });
    if (!r.ok) throw new Error('imagery ' + r.status);
    const blob = await r.blob();
    return createImageBitmap(blob);
  })();
  imgCache.set(url, p);
  p.catch(() => imgCache.delete(url));
  return p;
}

// Returns { canvas, tex, data (Uint8ClampedArray), res, ok } or null if nothing loaded.
export async function loadTileImagery(proj, minX, minZ, size, res, zoom, signal) {
  const [n, w] = proj.toLatLon(minX, minZ);
  const [s, e] = proj.toLatLon(minX + size, minZ + size);
  const [x0f, y0f] = tileXY(n, w, zoom);
  const [x1f, y1f] = tileXY(s, e, zoom);
  const c = document.createElement('canvas');
  c.width = c.height = res;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#5d6b4a';
  g.fillRect(0, 0, res, res);
  const jobs = [];
  for (let tx = Math.floor(x0f); tx <= Math.floor(x1f); tx++)
    for (let ty = Math.floor(y0f); ty <= Math.floor(y1f); ty++) {
      const url = URL_TPL.replace('{z}', zoom).replace('{x}', tx).replace('{y}', ty);
      jobs.push(
        loadImg(url, signal).then((bmp) => {
          const [la0, lo0] = tileLatLon(tx, ty, zoom);
          const [la1, lo1] = tileLatLon(tx + 1, ty + 1, zoom);
          const [ax, az] = proj.toLocal(la0, lo0);
          const [bx, bz] = proj.toLocal(la1, lo1);
          const k = res / size;
          // +0.6 px overdraw hides hairline seams between tiles
          g.drawImage(bmp, (ax - minX) * k - 0.3, (az - minZ) * k - 0.3, (bx - ax) * k + 0.6, (bz - az) * k + 0.6);
          return true;
        }, () => false)
      );
    }
  const results = await Promise.all(jobs);
  const ok = results.filter(Boolean).length;
  if (!ok) return null;
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { canvas: c, tex, data: g.getImageData(0, 0, res, res).data, res, ok, total: jobs.length };
}

// Find likely tree canopies: dark, green, textured pixels.
// Returns a Float32Array grid (cell metres) of canopy strength 0..1 and its size.
export function canopyGrid(img, size, cell = 2) {
  const N = Math.floor(size / cell);
  const out = new Float32Array(N * N);
  const k = img.res / size;
  const step = Math.max(1, Math.floor((cell * k) / 3));
  const d = img.data, R = img.res;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      let veg = 0, cnt = 0, lumSum = 0, lumSq = 0;
      const px0 = Math.floor(i * cell * k), py0 = Math.floor(j * cell * k), px1 = Math.floor((i + 1) * cell * k), py1 = Math.floor((j + 1) * cell * k);
      for (let y = py0; y < py1; y += step)
        for (let x = px0; x < px1; x += step) {
          const o = (Math.min(R - 1, y) * R + Math.min(R - 1, x)) * 4;
          const r = d[o], g = d[o + 1], b = d[o + 2];
          const lum = 0.3 * r + 0.59 * g + 0.11 * b;
          const exg = 2 * g - r - b;
          if (exg > 14 && lum < 118 && g > b) veg++;
          lumSum += lum;
          lumSq += lum * lum;
          cnt++;
        }
      if (!cnt) continue;
      const mean = lumSum / cnt;
      const sd = Math.sqrt(Math.max(0, lumSq / cnt - mean * mean));
      // canopies are clumpy: require some texture, darker than lawns
      out[j * N + i] = (veg / cnt) * (sd > 6 ? 1 : 0.6) * (mean < 105 ? 1 : 0.7);
    }
  return { grid: out, N, cell };
}
