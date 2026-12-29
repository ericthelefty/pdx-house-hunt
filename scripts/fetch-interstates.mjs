// Saves the interstate freeways around Portland (I-5, I-84, I-205, I-405), plus Martin Luther King Jr Blvd
// (treated like a freeway at Eric's request), from OpenStreetMap
// as simplified lines in interstates.json. The app measures each home's distance to them.
// Run by .github/workflows/places.yml. If Overpass fails, the existing file is kept.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const BBOX = '45.38,-122.90,45.68,-122.40'; // south,west,north,east: Portland plus a margin
const QUERY = `[out:json][timeout:120];(way["highway"="motorway"]["ref"~"I ?-?(5|84|205|405)"](${BBOX});way["highway"~"^(trunk|primary|secondary)$"]["name"~"Martin Luther King"](${BBOX}););out geom;`;
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function overpass() {
  for (const ep of ENDPOINTS) {
    try {
      const r = await fetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pdx-house-hunt (GitHub Action)' },
        body: 'data=' + encodeURIComponent(QUERY), signal: AbortSignal.timeout(150000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!Array.isArray(j.elements) || !j.elements.length) throw new Error('no elements');
      console.log(`Got ${j.elements.length} motorway ways from ${ep}`);
      return j.elements;
    } catch (e) { console.warn(`Failed at ${ep}: ${e.message}`); }
  }
  throw new Error('All Overpass servers failed');
}

// Douglas–Peucker in local meters
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const lat0 = pts[0][0] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  const xy = pts.map(([la, ln]) => [ln * kx, la * ky]);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let best = -1, bd = 0;
    const [x1, y1] = xy[a], [x2, y2] = xy[b], dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i]; let t = L2 ? ((x - x1) * dx + (y - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)); if (d > bd) { bd = d; best = i; }
    }
    if (bd > tol) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

try {
  const ways = await overpass();
  const roads = [];
  for (const w of ways) {
    if (!w.geometry) continue;
    const mlk = /Martin Luther King/.test(w.tags.name || '');
    const ref = mlk ? 'MLK Blvd' : ((w.tags.ref || '').match(/I ?-?(5|84|205|405)(?![0-9])/) || [])[1];
    if (!ref) continue;
    const pts = simplify(w.geometry.map(g => [+g.lat.toFixed(5), +g.lon.toFixed(5)]), 8);
    roads.push({ ref: mlk ? ref : 'I-' + ref, pts });
  }
  roads.sort((a, b) => a.ref.localeCompare(b.ref) || a.pts[0][0] - b.pts[0][0]);
  const out = { updated: new Date().toISOString(), source: 'OpenStreetMap contributors (ODbL), via Overpass API', roads };
  if (existsSync('interstates.json')) {
    const prev = JSON.parse(readFileSync('interstates.json', 'utf8'));
    if (JSON.stringify(prev.roads) === JSON.stringify(roads)) { console.log('No changes to interstates.'); process.exit(0); }
  }
  writeFileSync('interstates.json', JSON.stringify(out) + '\n');
  console.log(`Saved ${roads.length} interstate segments (${roads.reduce((n, r) => n + r.pts.length, 0)} points)`);
} catch (e) {
  console.warn('Interstates not updated:', e.message);
}
