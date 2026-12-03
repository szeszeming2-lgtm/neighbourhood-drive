// Graphics presets.
export const QUALITY = {
  low: {
    label: 'Low', pixelRatio: 0.75, maxPR: 1, minPR: 0.5, antialias: false, bloom: false, shadowSize: 0, shadowExtent: 60,
    treeDensity: 0.45, treeDetail: 1, leafCards: false, shadowCards: false, viewDist: 520, fogDensity: 0.0032, terrainStep: 5, splatRes: 512,
    imgRes: 512, imgZoom: 17, prError: 14, prBytes: 2.5e8, traffic: 6, peds: 6, parked: 0.22, lampLights: 0, rainDrops: 900, mirror: false, ring: 1, envSize: 64,
  },
  medium: {
    label: 'Medium', pixelRatio: 1, maxPR: 1.5, minPR: 0.6, antialias: false, bloom: false, shadowSize: 1024, shadowExtent: 60,
    treeDensity: 0.7, treeDetail: 2, leafCards: false, shadowCards: false, viewDist: 700, fogDensity: 0.0024, terrainStep: 4, splatRes: 512,
    imgRes: 1024, imgZoom: 18, prError: 9, prBytes: 4e8, traffic: 12, peds: 12, parked: 0.3, lampLights: 4, rainDrops: 1800, mirror: false, ring: 1, envSize: 128,
  },
  high: {
    label: 'High', pixelRatio: 1, maxPR: 2, minPR: 0.75, antialias: true, bloom: true, shadowSize: 2048, shadowExtent: 75,
    treeDensity: 1, treeDetail: 3, leafCards: true, shadowCards: false, viewDist: 900, fogDensity: 0.0017, terrainStep: 3, splatRes: 1024,
    imgRes: 2048, imgZoom: 19, prError: 4, prBytes: 8e8, traffic: 20, peds: 20, parked: 0.36, lampLights: 8, rainDrops: 3500, mirror: true, ring: 1, envSize: 256, ao: 1,
  },
  ultra: {
    label: 'Ultra', pixelRatio: 1, maxPR: 2.5, minPR: 0.9, antialias: true, bloom: true, shadowSize: 4096, shadowExtent: 90,
    treeDensity: 1.25, treeDetail: 3, leafCards: true, shadowCards: true, viewDist: 1150, fogDensity: 0.0013, terrainStep: 2.5, splatRes: 1024,
    imgRes: 2048, imgZoom: 19, prError: 2.5, prBytes: 1.2e9, traffic: 30, peds: 30, parked: 0.4, lampLights: 12, rainDrops: 6000, mirror: true, ring: 2, envSize: 256, ao: 2,
  },
};
export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}
export function suggestedQuality() {
  if (isTouchDevice()) {
    const mem = navigator.deviceMemory || 4;
    return mem >= 6 && Math.min(screen.width, screen.height) >= 390 ? 'medium' : 'low';
  }
  return 'high';
}
