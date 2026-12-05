// Elige un recorrido de demostración (OSRM) que pase por radares variados y lo guarda en app/data/demo.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dist } from '../app/convert.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'app', 'data', 'radares.json'), 'utf8'));
const CANDIDATES = [
  ['Castelldefels → Barcelona por la C-31 y la Gran Via', [[1.9767, 41.2797], [2.1490, 41.3751]]],
  ['Martorell → Barcelona por la A-2 y la B-23', [[1.9305, 41.4743], [2.1300, 41.3880]]],
  ['Badalona → Esplugues por la Ronda de Dalt', [[2.2474, 41.4500], [2.0880, 41.3770]]],
  ['Mollet → Barcelona por la C-33 y la Meridiana', [[2.2130, 41.5400], [2.1800, 41.4040]]],
  ['El Prat → Barcelona por la Ronda Litoral', [[2.0950, 41.3260], [2.1950, 41.4000]]],
];

function segDist(p, a, b) {
  const kx = Math.cos(p[0] * Math.PI / 180) * 111320, ky = 110540;
  const px = (p[1] - a[1]) * kx, py = (p[0] - a[0]) * ky, vx = (b[1] - a[1]) * kx, vy = (b[0] - a[0]) * ky;
  const L2 = vx * vx + vy * vy;
  const t = L2 ? Math.max(0, Math.min(1, (px * vx + py * vy) / L2)) : 0;
  return Math.hypot(px - t * vx, py - t * vy);
}

let best = null;
for (const [name, pts] of CANDIDATES) {
  const url = `https://router.project-osrm.org/route/v1/driving/${pts.map((p) => p.join(',')).join(';')}?overview=full&geometries=geojson`;
  const r = await fetch(url, { headers: { 'User-Agent': 'radares-pwa-build/1.0' } });
  if (!r.ok) { console.log(name, 'OSRM', r.status); continue; }
  const j = await r.json();
  const coords = j.routes[0].geometry.coordinates.map(([lo, la]) => [Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5]);
  const kinds = {};
  for (const it of data.items) {
    if (it.k === 'vig' || it.k === 'aviso' || it.k === 'movil') continue;
    if (dist(it.a, it.o, coords[0][0], coords[0][1]) > 40000) continue;
    for (let i = 1; i < coords.length; i++) {
      if (segDist([it.a, it.o], coords[i - 1], coords[i]) < 30) { kinds[it.k] = (kinds[it.k] || 0) + 1; break; }
    }
  }
  const n = Object.values(kinds).reduce((a, b) => a + b, 0);
  const score = n + Object.keys(kinds).length * 4 + (kinds.tramo ? 6 : 0);
  console.log(`${name}: ${(j.routes[0].distance / 1000).toFixed(1)} km, ${n} radares`, kinds);
  if (!best || score > best.score) best = { score, name, coords, km: j.routes[0].distance / 1000 };
  await new Promise((res) => setTimeout(res, 1200));
}
fs.writeFileSync(path.join(ROOT, 'app', 'data', 'demo.json'), JSON.stringify({ name: best.name, km: Math.round(best.km * 10) / 10, coords: best.coords }));
console.log('Elegido:', best.name, best.coords.length, 'puntos');
