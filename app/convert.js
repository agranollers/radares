// Convierte el feed GeoJSON de «Radares Anunciados» al formato compacto de la app.
// Lo usan el script de construcción (Node) y la propia app al actualizar los datos.
// Formato de cada elemento:
//   i id · k tipo · a lat · o lon · v límite km/h · vs 'o' si el límite sale de OpenStreetMap
//   b rumbo del sentido vigilado (grados) · bc confianza ('h' alta, 'l' baja, 'm' calculado)
//   n nombre · d sentido · r carretera · f/t fechas de validez · e [lat,lon] fin de tramo
//   L longitud del tramo en m · p polilínea [[lat,lon],…] (tramos de vigilancia) · s fuente

export const KINDS = {
  fijo:     { label: 'Radar fijo',          mide: 'Mide tu velocidad instantánea al pasar por el punto.' },
  tramo:    { label: 'Radar de tramo',      mide: 'Mide tu velocidad media entre la entrada y la salida del tramo.' },
  semaforo: { label: 'Radar de semáforo',   mide: 'Fotografía a quien pasa con el semáforo en rojo.' },
  remolque: { label: 'Radar en remolque',   mide: 'Radar móvil sobre remolque del Servei Català de Trànsit: puede estar o no. Mide la velocidad instantánea.' },
  movil:    { label: 'Radar móvil anunciado', mide: 'Control con radar móvil anunciado por el ayuntamiento para hoy. Mide la velocidad instantánea.' },
  habitual: { label: 'Zona habitual de radar móvil', mide: 'Lugar donde se multa a menudo con radar móvil, según los datos de multas del ayuntamiento.' },
  vig:      { label: 'Tramo de vigilancia', mide: 'Tramo donde la DGT intensifica los controles con radar móvil (tramo INVIVE).' },
  aviso:    { label: 'Aviso sin confirmar', mide: 'Aviso de un usuario de OpenStreetMap, sin confirmar.' },
};

const KIND_MAP = {
  fixed: 'fijo', section: 'tramo', trailer: 'remolque', mobile_announced: 'movil',
  mobile_recurring: 'habitual', reported: 'aviso', stretch: 'vig', red_light: 'semaforo',
};

const R = 6371008.8;
const rad = (d) => d * Math.PI / 180;
export function dist(a1, o1, a2, o2) {
  const dA = rad(a2 - a1), dO = rad(o2 - o1);
  const h = Math.sin(dA / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a1, o1, a2, o2) {
  const y = Math.sin(rad(o2 - o1)) * Math.cos(rad(a2));
  const x = Math.cos(rad(a1)) * Math.sin(rad(a2)) - Math.sin(rad(a1)) * Math.cos(rad(a2)) * Math.cos(rad(o2 - o1));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
export function angleDiff(x, y) { const d = Math.abs(((x - y) % 360 + 360) % 360); return d > 180 ? 360 - d : d; }

const r5 = (x) => Math.round(x * 1e5) / 1e5;

function cleanName(name, road) {
  let n = String(name || '').replace(/^(Radar (fijo|de tramo|en remolque|anunciado|móvil frecuente|de semáforo)|Tramo de radar móvil|Tramo)\s*/i, '').trim();
  n = n.replace(/^radar\s+(?=\S)/i, '');
  if (!n || /^radar$/i.test(n)) n = road || '';
  return n;
}

function kmRangeLength(name) {
  const m = String(name || '').match(/km\s*(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const L = Math.abs(parseFloat(m[2].replace(',', '.')) - parseFloat(m[1].replace(',', '.'))) * 1000;
  return L > 200 && L < 60000 ? Math.round(L) : null;
}

function lineLength(coords) {
  let L = 0;
  for (let j = 1; j < coords.length; j++) L += dist(coords[j - 1][1], coords[j - 1][0], coords[j][1], coords[j][0]);
  return L;
}

function travelBearing(p) {
  if (p.direction_semantics === 'travel' && typeof p.bearing === 'number') {
    return { b: Math.round(p.bearing), bc: p.direction_confidence === 'high' ? 'h' : 'l' };
  }
  return { b: null, bc: null };
}

// enrich: mapa id → { v: límite km/h, n: nombre de la vía } obtenido de OpenStreetMap en la construcción
export function convertFeed(geo, enrich = {}) {
  const feats = (geo && geo.features) || [];
  const items = [];
  const groups = new Map();   // tramos: base → {from, to}
  const lines = new Map();    // id → LineString
  for (const f of feats) {
    if (f.geometry && f.geometry.type === 'LineString') lines.set(String(f.id), f);
  }
  for (const f of feats) {
    const p = f.properties || {};
    if (p.active === false) continue;
    const k = KIND_MAP[p.kind];
    if (!k || !f.geometry) continue;
    const id = String(f.id);
    if (f.geometry.type === 'LineString') continue; // se tratan después
    if (k === 'tramo') {
      const m = id.match(/^(.*)-(from|to)$/);
      if (m) {
        const g = groups.get(m[1]) || {};
        g[m[2]] = f;
        groups.set(m[1], g);
        continue;
      }
    }
    const [lon, lat] = f.geometry.coordinates;
    const it = { i: id, k, a: r5(lat), o: r5(lon) };
    let v = typeof p.maxspeed === 'number' ? p.maxspeed : null;
    const en = enrich[id] || {};
    if (v == null && en.v) { v = en.v; it.vs = 'o'; }
    if (v != null) it.v = v;
    const tb = travelBearing(p);
    if (tb.b != null) { it.b = tb.b; it.bc = tb.bc; }
    it.n = cleanName(p.name, p.road_ref) || en.n || '';
    if (p.direction && !/^\d+$/.test(p.direction) && p.direction !== 'both') it.d = p.direction;
    if (p.road_ref) it.r = p.road_ref;
    if (p.valid_from) it.f = p.valid_from;
    if (p.valid_to) it.t = p.valid_to;
    if (k === 'tramo') { const L = kmRangeLength(p.name); if (L) it.L = L; }
    it.s = p.source;
    items.push(it);
  }
  const usedLines = new Set();
  for (const [base, g] of groups) {
    const a = g.from || g.to;
    const p = a.properties || {};
    const [lon, lat] = a.geometry.coordinates;
    const id = g.from ? base : base + '-to';
    const it = { i: id, k: 'tramo', a: r5(lat), o: r5(lon) };
    let v = (g.from && g.from.properties.maxspeed) || (g.to && g.to.properties.maxspeed) || null;
    const line = lines.get(base);
    if (!v && line && line.properties.maxspeed) v = line.properties.maxspeed;
    const en = enrich[id] || {};
    if (!v && en.v) { v = en.v; it.vs = 'o'; }
    if (v) it.v = v;
    const lc = line && line.geometry.coordinates.length >= 2 ? line.geometry.coordinates : null;
    if (g.from && (g.to || lc)) {
      const [lo2, la2] = g.to ? g.to.geometry.coordinates : lc[lc.length - 1];
      it.e = [r5(la2), r5(lo2)];
      const tb = travelBearing(p);
      if (tb.b != null) { it.b = tb.b; it.bc = tb.bc; }
      else { it.b = Math.round(bearing(lat, lon, la2, lo2)); it.bc = 'm'; }
      it.L = Math.round(line ? lineLength(line.geometry.coordinates) : dist(lat, lon, la2, lo2) * 1.05);
      if (line) usedLines.add(base);
    } else {
      const L = kmRangeLength(p.name); if (L) it.L = L;
      if (!g.from) it.end = 1; // solo conocemos el final del tramo
      if (line) usedLines.add(base); // su línea no es un tramo de vigilancia
    }
    it.n = cleanName(p.name, p.road_ref) || en.n || '';
    if (p.direction && !/^\d+$/.test(p.direction) && p.direction !== 'both') it.d = p.direction;
    if (p.road_ref) it.r = p.road_ref;
    it.s = p.source;
    items.push(it);
  }
  for (const [id, f] of lines) {
    if (usedLines.has(id)) continue;
    const p = f.properties || {};
    if (p.active === false || !KIND_MAP[p.kind]) continue;
    const pts = f.geometry.coordinates.map(([lo, la]) => [r5(la), r5(lo)]);
    if (pts.length < 2) continue;
    if (p.source !== 'dgt_invive') {
      // tramo de radar de velocidad media que el feed solo da como línea (DGT, OSM, ayuntamientos);
      // solo los tramos INVIVE de la DGT son tramos de vigilancia con radar móvil
      const [a1, o1] = pts[0], [a2, o2] = pts[pts.length - 1];
      const numDir = /^\d+(\.\d+)?$/.test(String(p.direction || ''));
      const it = { i: id, k: 'tramo', a: a1, o: o1, e: [a2, o2], b: numDir ? Math.round(+p.direction) : Math.round(bearing(a1, o1, a2, o2)), bc: numDir ? 'l' : 'm', L: Math.round(lineLength(f.geometry.coordinates)) };
      const en = enrich[id] || {};
      if (typeof p.maxspeed === 'number') it.v = p.maxspeed; else if (en.v) { it.v = en.v; it.vs = 'o'; }
      it.n = cleanName(p.name, p.road) || en.n || '';
      if (p.road) it.r = p.road;
      if (p.direction && !/^\d+$/.test(p.direction) && p.direction !== 'both') it.d = p.direction;
      it.s = p.source;
      items.push(it);
      continue;
    }
    const it = { i: id, k: 'vig', a: pts[0][0], o: pts[0][1], p: pts };
    if (typeof p.maxspeed === 'number') it.v = p.maxspeed;
    it.n = cleanName(p.name, p.road);
    if (p.road) it.r = p.road;
    if (p.km_from != null && p.km_to != null) { it.kf = p.km_from; it.kt = p.km_to; }
    if (p.direction && !/^\d+$/.test(p.direction) && p.direction !== 'both') it.d = p.direction;
    it.s = p.source;
    items.push(it);
  }
  return items;
}

// Límite de velocidad de una vía de OpenStreetMap (km/h) o null
export function parseMaxspeed(s) {
  if (s == null) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{1,3})(\s*mph)?$/i);
  if (m) { const n = +m[1]; return m[2] ? Math.round(n * 1.609) : n; }
  const named = { 'ES:urban': 50, 'ES:zone30': 30, 'ES:zone20': 20, 'ES:living_street': 20, 'ES:motorway': 120, 'ES:rural': 90 };
  if (named[s]) return named[s];
  m = s.match(/^(\d{1,3});/); // «50;30» → el menor
  if (m) return Math.min(...s.split(';').map((x) => parseInt(x, 10)).filter((x) => x > 0));
  return null;
}

// Elige la vía más plausible de una respuesta de Overpass (out tags geom) para un punto
// opts: { heading (grados) o null, ref (carretera) o null, maxDist (m) }
export function pickWay(ways, lat, lon, opts = {}) {
  const maxDist = opts.maxDist || 35;
  let best = null;
  for (const w of ways) {
    const g = w.geometry || [];
    const tags = w.tags || {};
    for (let j = 1; j < g.length; j++) {
      const d = segDist(lat, lon, g[j - 1].lat, g[j - 1].lon, g[j].lat, g[j].lon);
      if (d > maxDist) continue;
      const segB = bearing(g[j - 1].lat, g[j - 1].lon, g[j].lat, g[j].lon);
      let score = d;
      let forward = null;
      if (opts.heading != null) {
        const diff = angleDiff(segB, opts.heading);
        forward = diff < 90;
        const oneway = tags.oneway === 'yes' || tags.junction === 'roundabout' || tags.highway === 'motorway';
        const align = oneway ? diff : Math.min(diff, 180 - diff);
        if (oneway && diff > 100) score += 40;      // sentido contrario de una vía de sentido único
        else score += align > 40 ? 20 : align / 4;
      }
      const minor = { service: 1, living_street: 1, track: 1, pedestrian: 1, footway: 1, cycleway: 1, path: 1 };
      if (minor[tags.highway]) score += 15;
      if (opts.ref) {
        const refs = String(tags.ref || '').toUpperCase().split(/[;,]/).map((x) => x.trim());
        if (refs.includes(String(opts.ref).toUpperCase())) score -= 15; else if (tags.ref) score += 10;
      }
      if (!best || score < best.score) best = { score, way: w, forward };
    }
  }
  if (!best) return null;
  const t = best.way.tags || {};
  const fw = parseMaxspeed(t['maxspeed:forward']);
  const bw = parseMaxspeed(t['maxspeed:backward']);
  const base = parseMaxspeed(t.maxspeed);
  let v = base;
  if (fw || bw) {
    if (best.forward === true) v = fw || base;
    else if (best.forward === false) v = bw || base;
    else v = Math.min(...[fw, bw, base].filter(Boolean));
  }
  return { v: v || null, id: best.way.id, ref: t.ref || null, name: t.name || null, highway: t.highway };
}

function segDist(la, lo, a1, o1, a2, o2) {
  // distancia de un punto a un segmento, en una proyección local (válida a pocas decenas de metros)
  const kx = Math.cos(rad(la)) * 111320, ky = 110540;
  const px = (lo - o1) * kx, py = (la - a1) * ky;
  const vx = (o2 - o1) * kx, vy = (a2 - a1) * ky;
  const L2 = vx * vx + vy * vy;
  let t = L2 ? (px * vx + py * vy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = px - t * vx, dy = py - t * vy;
  return Math.sqrt(dx * dx + dy * dy);
}
