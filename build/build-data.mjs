// Genera app/data/radares.json
//   node build/build-data.mjs            descarga el feed y completa los límites con OpenStreetMap
//   node build/build-data.mjs --offline  usa raw/feed.geojson ya descargado
//   node build/build-data.mjs --cache    no consulta límites ni nombres nuevos (solo la caché)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertFeed, pickWay, parseMaxspeed } from '../app/convert.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'raw');
const OUT = path.join(ROOT, 'app', 'data', 'radares.json');
const FEED_URL = 'https://geiserx.github.io/radares-anunciados-ha/feed.geojson';
// los espejos (kumi, private.coffee) fallan a menudo; se prueban después del principal
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
let ov = 0;
const UA = 'radares-pwa-build/1.0';
const offline = process.argv.includes('--offline');
const cacheOnly = process.argv.includes('--cache'); // no consulta Overpass: usa solo lo ya guardado
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(q, tries = 12) {
  for (let t = 1; t <= tries; t++) {
    try {
      const res = await fetch(OVERPASS[ov], {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (res.ok) { const txt = await res.text(); if (txt.trimStart().startsWith('{')) return JSON.parse(txt); console.warn('  Overpass respuesta no JSON'); }
      else
      console.warn(`  Overpass ${res.status} (${OVERPASS[ov]}), reintento ${t}`);
    } catch (e) { console.warn('  Overpass error', e.message, 'reintento', t); }
    ov = (ov + 1) % OVERPASS.length;
    await sleep(Math.min(60000, 6000 * t));
  }
  throw new Error('Overpass no responde');
}

// 1. Feed
let geo;
const feedFile = path.join(RAW, 'feed.geojson');
if (offline) {
  geo = JSON.parse(fs.readFileSync(feedFile, 'utf8'));
} else {
  const res = await fetch(FEED_URL, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error('Feed ' + res.status);
  const txt = await res.text();
  fs.writeFileSync(feedFile, txt);
  geo = JSON.parse(txt);
}
console.log('Feed:', geo.features.length, 'elementos');

// 2. Radares de semáforo de OpenStreetMap (no vienen en el feed)
const rlFile = path.join(RAW, 'semaforos.json');
let rl;
if (offline && fs.existsSync(rlFile)) rl = JSON.parse(fs.readFileSync(rlFile, 'utf8'));
else {
  rl = await overpass('[out:json][timeout:170];area["ISO3166-1"="ES"][admin_level=2]->.es;(relation[type=enforcement][enforcement=traffic_signals](area.es);node[enforcement=traffic_signals](area.es););out body;>;out skel qt;');
  fs.writeFileSync(rlFile, JSON.stringify(rl));
}
const nodes = new Map(rl.elements.filter((e) => e.type === 'node' && e.lat != null).map((e) => [e.id, e]));
const extra = [];
for (const e of rl.elements) {
  let at = null, from = null, maxspeed = null;
  if (e.type === 'relation') {
    const m = (role) => e.members.find((x) => x.type === 'node' && x.role === role && nodes.has(x.ref));
    const dev = m('device') || m('to') || m('from');
    if (!dev) continue;
    at = nodes.get(dev.ref);
    const fr = m('from');
    if (fr && fr.ref !== dev.ref) from = nodes.get(fr.ref);
    maxspeed = parseMaxspeed(e.tags && e.tags.maxspeed);
  } else if (e.type === 'node' && e.tags && e.tags.enforcement === 'traffic_signals') {
    at = e;
  } else continue;
  const props = {
    name: 'Radar de semáforo', source: 'osm_semaforo', kind: 'red_light', active: true,
    maxspeed: maxspeed || null, url: `https://www.openstreetmap.org/${e.type}/${e.id}`,
    attribution: '© OpenStreetMap contributors (ODbL 1.0)',
  };
  if (from) {
    const y = Math.sin((at.lon - from.lon) * Math.PI / 180) * Math.cos(at.lat * Math.PI / 180);
    const x = Math.cos(from.lat * Math.PI / 180) * Math.sin(at.lat * Math.PI / 180) - Math.sin(from.lat * Math.PI / 180) * Math.cos(at.lat * Math.PI / 180) * Math.cos((at.lon - from.lon) * Math.PI / 180);
    props.bearing = Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
    props.direction_semantics = 'travel';
    props.direction_confidence = 'high';
  }
  extra.push({ type: 'Feature', id: `osm-rl-${e.type}-${e.id}`, geometry: { type: 'Point', coordinates: [at.lon, at.lat] }, properties: props });
}
console.log('Semáforos (OSM):', extra.length);
const all = { type: 'FeatureCollection', features: [...geo.features, ...extra] };

// 3. Límites que faltan, desde OpenStreetMap
const cacheFile = path.join(RAW, 'enrich-cache.json');
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
const first = convertFeed(all, {});
const need = first.filter((x) => (x.v == null && ['fijo', 'tramo', 'remolque', 'habitual'].includes(x.k)) || (!x.n && x.k !== 'vig'));
const key = (x) => `${x.i}@${x.a},${x.o}`;
const todo = cacheOnly ? [] : need.filter((x) => !(key(x) in cache));
console.log('Sin límite o sin nombre:', need.length, '· por consultar:', todo.length);
const BATCH = 50;
for (let s = 0; s < todo.length; s += BATCH) {
  const part = todo.slice(s, s + BATCH);
  // vías con límite, y además vías con nombre para los radares que no lo tienen
  const q = '[out:json][timeout:170];(' + part.map((x) => `way[highway][~"^maxspeed(:forward|:backward)?$"~"."](around:40,${x.a},${x.o});` + (x.n ? '' : `way[highway][~"^(name|ref)$"~"."](around:30,${x.a},${x.o});`)).join('') + ');out tags geom;';
  let r;
  try { r = await overpass(q); } catch (e) { console.warn('  Overpass no responde: se sigue con lo que hay en la caché'); break; }
  const ways = r.elements.filter((e) => e.type === 'way');
  for (const x of part) {
    const w = pickWay(ways.filter((y) => Object.keys(y.tags || {}).some((t) => t.startsWith('maxspeed'))), x.a, x.o, { heading: x.b ?? null, ref: x.r || null, maxDist: 40 });
    const wn = x.n ? null : pickWay(ways.filter((y) => y.tags && (y.tags.name || y.tags.ref)), x.a, x.o, { heading: x.b ?? null, maxDist: 30 });
    cache[key(x)] = { v: w ? w.v : null, n: wn ? (wn.name || wn.ref) : null };
  }
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  console.log(`  ${Math.min(s + BATCH, todo.length)}/${todo.length}`);
  await sleep(2500);
}
// lo que ya tenía el archivo anterior se conserva si esta vez no se ha podido consultar
let prevEnrich = {};
try {
  const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  prevEnrich = prev.enrich || Object.fromEntries(Object.entries(prev.speeds || {}).map(([k, v]) => [k, { v }]));
} catch {}
const enrich = {};
for (const x of need) {
  const cc = cache[key(x)] || {}, pp = prevEnrich[x.i] || {};
  const c = { v: cc.v || pp.v, n: cc.n || pp.n };
  const e = {};
  if (x.v == null && c.v) e.v = c.v;
  if (!x.n && c.n) e.n = c.n;
  if (e.v || e.n) enrich[x.i] = e;
}
const nv = Object.values(enrich).filter((e) => e.v).length, nn = Object.values(enrich).filter((e) => e.n).length;
console.log('Completados desde OSM: límite', nv, '· nombre', nn, 'de', need.length);

// 4. Salida
const items = convertFeed(all, enrich);
const dupIds = items.length - new Set(items.map((x) => x.i)).size;
if (dupIds) console.warn('Aviso: identificadores repetidos', dupIds);
const byKind = {};
for (const x of items) byKind[x.k] = (byKind[x.k] || 0) + 1;
const out = {
  generated: new Date().toISOString(),
  feed: FEED_URL,
  count: items.length,
  byKind,
  enrich,      // límites y nombres de OSM, para conservarlos al actualizar desde el feed
  extra,       // semáforos de OSM, que el feed no trae
  items,
};
fs.writeFileSync(OUT, JSON.stringify(out));
console.log('Escrito', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB', byKind);
