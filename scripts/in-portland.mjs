// Point-in-polygon test against the City of Portland boundary (portland-boundary.json).
import { readFileSync } from 'node:fs';
const B = JSON.parse(readFileSync(new URL('../portland-boundary.json', import.meta.url), 'utf8'));
function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function inPortland(lat, lng) {
  if (lat == null || lng == null) return false;
  return B.coordinates.some(poly => inRing(lng, lat, poly[0]) && !poly.slice(1).some(h => inRing(lng, lat, h)));
}
