// Neighbourhood Drive can also run inside REALITY AI (same website, at /drive/). There, REALITY AI's
// Settings → API keys is the one place for keys: its server writes the Google / Cesium keys into
// site-config.js for us (ND_SITE.host = 'reality-ai'), and it hands over the place to drive.
// On its own (GitHub Pages) none of this is active.
const SITE = window.ND_SITE || {};

function sameOriginParent() {
  try {
    return window.parent !== window && window.parent.location.origin === location.origin;
  } catch (e) {
    return false; // a different website framed us: never trust it
  }
}

export const HOSTED = SITE.host === 'reality-ai' && sameOriginParent();

/** Tells REALITY AI something ('close' = back to the map, 'open-keys' = show Settings → API keys). */
export function hostSend(type, data = {}) {
  if (!HOSTED) return;
  window.parent.postMessage({ source: 'neighbourhood-drive', type, ...data }, location.origin);
}

const HANDOFF = 'nd.host.start';

/** The place REALITY AI asked us to drive (read once), or null. */
export function takeHandoff() {
  if (!HOSTED) return null;
  try {
    const raw = sessionStorage.getItem(HANDOFF);
    sessionStorage.removeItem(HANDOFF);
    return validPlace(raw && JSON.parse(raw));
  } catch (e) {
    return null;
  }
}

export function validPlace(p) {
  if (!p || typeof p !== 'object') return null;
  const lat = Number(p.lat), lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const text = (v) => (typeof v === 'string' ? v.slice(0, 160) : '');
  return { lat, lon, main: text(p.main), sub: text(p.sub) };
}
