import { KINDS, dist, bearing, angleDiff, convertFeed, pickWay } from './convert.js';

const FEED_URL = 'https://geiserx.github.io/radares-anunciados-ha/feed.geojson';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const nf = (n, d = 0) => Number(n).toLocaleString('es-ES', { maximumFractionDigits: d, minimumFractionDigits: d });

// ---------- ajustes ----------
const DEF = {
  antic: 'normal', tol: '3', voz: true, pitido: true, via: true, tema: 'auto',
  kinds: { fijo: true, tramo: true, semaforo: true, remolque: true, movil: true, habitual: true, vig: true, aviso: false },
};
let S = structuredClone(DEF);
try { const s = JSON.parse(localStorage.getItem('radares-ajustes') || 'null'); if (s) S = { ...DEF, ...s, kinds: { ...DEF.kinds, ...(s.kinds || {}) } }; } catch {}
const saveSettings = () => { try { localStorage.setItem('radares-ajustes', JSON.stringify(S)); } catch {} };

const ICON = {
  fijo: '<path d="M4 8h11v8H4z"/><circle cx="9.5" cy="12" r="2.2"/><path d="M15 10l5-2v8l-5-2"/>',
  tramo: '<path d="M2 9h6v5H2zM16 9h6v5h-6z"/><path d="M8 11.5h8" stroke-dasharray="2 2"/>',
  semaforo: '<rect x="8" y="2.5" width="8" height="19" rx="2"/><circle cx="12" cy="7" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="17" r="1.6"/>',
  remolque: '<path d="M3 8h12v7H3z"/><circle cx="7" cy="17.5" r="1.8"/><path d="M15 13h6M9 11.5h2"/>',
  movil: '<path d="M7 5h10v6H7z"/><circle cx="12" cy="8" r="1.6"/><path d="M12 11v4M8 21l4-6 4 6"/>',
  habitual: '<path d="M12 21s-6-5.5-6-10a6 6 0 0 1 12 0c0 4.5-6 10-6 10z"/><path d="M9.5 10.5a2.5 2.5 0 1 0 5 0"/><path d="M14.5 10.5l-1-1"/>',
  vig: '<path d="M8 3 5 21M16 3l3 18"/><path d="M12 5v2M12 10v3M12 16v3"/>',
  aviso: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 17h.01"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k] || ICON.fijo}</svg>`;
const SPOKEN = { fijo: 'Radar fijo', tramo: 'Radar de tramo', semaforo: 'Radar de semáforo', remolque: 'Posible radar en remolque', movil: 'Radar móvil anunciado', habitual: 'Zona habitual de radar móvil', vig: 'Tramo de vigilancia', aviso: 'Posible radar, sin confirmar' };
const label = (it) => (it.k === 'tramo' && it.end ? 'Final de tramo' : KINDS[it.k].label);

// ---------- datos ----------
let DATA = null;
const GRID = new Map();
const CELL = 0.02;
const ck = (a, o) => Math.floor(a / CELL) + ',' + Math.floor(o / CELL);
function index(items) {
  GRID.clear();
  for (const it of items) {
    const pts = it.k === 'vig' ? [it.p[0], it.p[it.p.length - 1]] : [[it.a, it.o]];
    const keys = new Set(pts.map(([a, o]) => ck(a, o)));
    for (const k of keys) { if (!GRID.has(k)) GRID.set(k, []); GRID.get(k).push(it); }
  }
}
function nearItems(lat, lon, r) {
  const da = Math.ceil(r / (CELL * 111000)), dO = Math.ceil(r / (CELL * 111000 * Math.cos(lat * Math.PI / 180)));
  const a0 = Math.floor(lat / CELL), o0 = Math.floor(lon / CELL), out = new Set();
  for (let i = -da; i <= da; i++) for (let j = -dO; j <= dO; j++) for (const it of GRID.get(a0 + i + ',' + (o0 + j)) || []) out.add(it);
  return out;
}
async function loadData() {
  const base = await (await fetch('data/radares.json')).json();
  let live = null;
  try { const c = await caches.open('radares-live'); const r = await c.match('live.json'); if (r) live = await r.json(); } catch {}
  DATA = live && live.generated > base.generated ? { ...base, ...live, origin: 'live' } : { ...base, origin: 'app' };
  index(DATA.items);
  showDataInfo();
}
async function refreshData(force) {
  if (!DATA || !navigator.onLine) return;
  if (!force && Date.now() - Date.parse(DATA.generated) < 6 * 3600e3) return;
  try {
    const res = await fetch(FEED_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const geo = await res.json();
    geo.features.push(...(DATA.extra || []));
    const items = convertFeed(geo, DATA.enrich || {});
    if (items.length < 1000) throw new Error('feed incompleto');
    const live = { generated: new Date().toISOString(), count: items.length, items };
    try { const c = await caches.open('radares-live'); await c.put('live.json', new Response(JSON.stringify(live), { headers: { 'Content-Type': 'application/json' } })); } catch {}
    DATA = { ...DATA, ...live, origin: 'live' };
    index(items);
    showDataInfo();
    if (force) toast(`Radares actualizados: ${nf(items.length)}`);
  } catch (e) { if (force) toast('No se han podido actualizar los radares. Se usan los guardados.'); }
}
function showDataInfo() {
  const d = new Date(DATA.generated);
  const txt = `${nf(DATA.items.length)} radares y tramos · datos del ${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })} a las ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}. Funcionan sin conexión.`;
  $('dataInfo').textContent = txt; $('dataInfo2').textContent = txt;
}

// ---------- estado ----------
const ST = {
  pos: null, speed: 0, heading: null, now: Date.now(), alerts: new Map(), cands: [], ahead: [], target: null,
  tramo: null, road: null, lastQ: null, ovIdx: 0, muted: false, vigSeen: new Map(), banner: null, lastWarn: 0, running: false, demo: null,
};
const now = () => ST.now;

// ---------- sonido y voz ----------
let AC = null, VOICE = null;
function pickVoice() {
  const vs = ('speechSynthesis' in window) ? speechSynthesis.getVoices() : [];
  VOICE = vs.find((v) => /es[-_]ES/i.test(v.lang) && v.localService) || vs.find((v) => /es[-_]ES/i.test(v.lang)) || vs.find((v) => /^es/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function say(txt) {
  ST.lastSaid = txt;
  (ST.log = ST.log || []).push(txt); if (ST.log.length > 50) ST.log.shift(); // para comprobar los avisos sin sonido
  if (ST.muted || !S.voz || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(txt);
    u.lang = 'es-ES'; if (VOICE) u.voice = VOICE; u.rate = 1.05; u.volume = 1;
    speechSynthesis.speak(u);
  } catch {}
}
function tone(seq) {
  if (ST.muted || !S.pitido || !AC) return;
  let t = AC.currentTime + 0.02;
  for (const [f, d] of seq) {
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d + 0.05); t += d + 0.06;
  }
}
const chime = () => tone([[660, 0.16], [990, 0.26]]);
const beepNear = () => tone([[1175, 0.09], [1175, 0.09], [1175, 0.09]]);
const warnTone = () => tone([[880, 0.16], [587, 0.16], [880, 0.16], [587, 0.16]]);
const passTone = () => tone([[523, 0.12]]);
const softTone = () => tone([[440, 0.2], [554, 0.3]]);

const spokenDist = (d) => (d < 1000 ? `${Math.max(50, Math.round(d / 50) * 50)} metros` : `${nf(Math.round(d / 100) / 10, d < 10000 ? 1 : 0)} kilómetros`);
const shownDist = (d) => (d < 1000 ? `${Math.max(10, Math.round(d / 10) * 10)}<small> m</small>` : `${nf(d / 1000, 1)}<small> km</small>`);
const km = (m) => `${nf(m / 1000, m < 10000 ? 1 : 0)} kilómetros`;

// ---------- GPS ----------
let watchId = null;
function startGPS() {
  if (!('geolocation' in navigator)) { toast('Este navegador no da la ubicación.'); return; }
  watchId = navigator.geolocation.watchPosition((p) => {
    const c = p.coords;
    onPos({ lat: c.latitude, lon: c.longitude, acc: c.accuracy, spd: c.speed, hdg: c.heading, t: Date.now() });
  }, (e) => {
    setStatus(e.code === 1 ? 'Sin permiso de ubicación: actívalo en el navegador' : 'Buscando GPS…', 'bad');
    if (e.code === 1) toast('Permite la ubicación para que la app pueda avisarte.');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}

function onPos(f) {
  const t = f.t || Date.now();
  const prev = ST.pos;
  let spd = f.spd != null && f.spd >= 0 && !Number.isNaN(f.spd) ? f.spd : null;
  let moved = 0;
  if (prev) {
    moved = dist(prev.lat, prev.lon, f.lat, f.lon);
    const dt = (t - prev.t) / 1000;
    if (spd == null && dt > 0) spd = moved / dt;
    if (ST.tramo && f.acc < 60) ST.tramo.d += moved;
  }
  if (f.hdg != null && !Number.isNaN(f.hdg) && (spd || 0) > 1.5) ST.heading = f.hdg;
  else if (prev && moved > 8) ST.heading = bearing(prev.lat, prev.lon, f.lat, f.lon);
  ST.speed = spd || 0;
  ST.now = t;
  ST.pos = { lat: f.lat, lon: f.lon, acc: f.acc, t };
  const acc = Math.round(f.acc || 0);
  setStatus(`GPS ±${acc} m · ${nf(DATA ? DATA.items.length : 0)} radares${ST.demo ? ' · demostración' : ''}`, acc <= 20 ? 'ok' : acc <= 60 ? 'mid' : 'bad');
  evaluate();
  maybeRoadQuery();
  render();
}

// ---------- lógica de avisos ----------
// el mismo radar puede venir dos veces: un punto por sentido, o de dos fuentes con coordenadas algo distintas
function twins(a, b) {
  if (a.k !== b.k) return false;
  const d = dist(a.a, a.o, b.a, b.o);
  return d < 40 || (a.s !== b.s && d < 160);
}
function localDate() { const d = new Date(now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function evaluate() {
  if (!DATA || !ST.pos) return;
  const { lat, lon } = ST.pos, v = ST.speed, h = ST.heading;
  const T = { corta: 20, normal: 30, larga: 45 }[S.antic] || 30;
  const far = clamp(v * T, v < 16.7 ? 250 : 450, 2000);
  const near = clamp(v * 9, 120, 450);
  const today = localDate();
  const cand = [], ahead = [];
  for (const it of nearItems(lat, lon, 5000)) {
    if (!S.kinds[it.k]) continue;
    if (it.k === 'movil' && ((it.f && today < it.f) || (it.t && today > it.t))) continue;
    if (it.k === 'vig') { handleVig(it, lat, lon, h); continue; }
    if (ST.tramo && ST.tramo.it === it) continue;
    const d = dist(lat, lon, it.a, it.o);
    let st = ST.alerts.get(it.i);
    if (st && st.passed) { if (d > 1500) ST.alerts.delete(it.i); continue; }
    if (h == null || v < 1.4) { if (st) { st.d = d; cand.push({ it, d, st }); } continue; } // parado: se mantiene lo que había
    const diff = angleDiff(h, bearing(lat, lon, it.a, it.o));
    if (st) {
      st.minD = Math.min(st.minD, d);
      if ((st.minD < 70 && d > st.minD + 35) || (diff > 110 && d < 200)) { passRadar(it, st); continue; }
    }
    const dirOk = it.b == null || angleDiff(h, it.b) <= (it.bc === 'h' ? 60 : it.bc === 'm' ? 90 : 75);
    if (!dirOk) continue;
    let cone = d < 120 ? 85 : d < 400 ? 60 : 45;
    if (it.b != null && angleDiff(h, it.b) < 35) cone += 20; // mira hacia tu sentido: casi seguro que está en tu vía, aunque haya curva
    if (diff > cone) { if (st && d > far + 300) ST.alerts.delete(it.i); continue; }
    if (d > far) { if (diff < 35) ahead.push({ it, d }); continue; }
    if (!st) { st = { it, s1: false, s2: false, minD: d, firstD: d, passed: false }; ST.alerts.set(it.i, st); }
    st.d = d;
    cand.push({ it, d, st });
  }
  cand.sort((a, b) => a.d - b.d);
  ahead.sort((a, b) => a.d - b.d);
  const same = (x, y) => twins(x.it, y.it); // se avisa una sola vez
  const kept = [];
  for (const c of cand) {
    const dup = kept.find((k) => same(k, c));
    if (dup) {
      dup.st.s1 = c.st.s1 = dup.st.s1 || c.st.s1;
      dup.st.s2 = c.st.s2 = dup.st.s2 || c.st.s2;
      dup.st.firstD = c.st.firstD = Math.max(dup.st.firstD, c.st.firstD);
      continue;
    }
    kept.push(c);
  }
  const keptAhead = [];
  for (const c of ahead) if (!keptAhead.some((k) => same(k, c)) && !kept.some((k) => same(k, c))) keptAhead.push(c);
  ST.cands = kept; ST.ahead = keptAhead;
  ST.target = cand[0] || null;
  if (ST.target) stageAlerts(ST.target, near);
  tramoUpdate();
  if (ST.banner && now() > ST.banner.until) ST.banner = null;
}

function phrase(it, d, kmh, lim, over) {
  let s = `${it.k === 'tramo' && it.end ? 'Final de tramo de radar' : SPOKEN[it.k]} a ${spokenDist(d)}.`;
  if (lim) s += it.k === 'tramo' && !it.end ? ` Velocidad media máxima ${lim}.` : ` Límite ${lim}.`;
  if (it.k === 'tramo' && !it.end && it.L) s += ` Tramo de ${km(it.L)}.`;
  if (over) s += ` Vas a ${Math.round(kmh)}.`;
  return s;
}
function stageAlerts(c, near) {
  const { it, d, st } = c;
  const kmh = ST.speed * 3.6, lim = it.v || null;
  const over = !!(lim && kmh > lim + +S.tol);
  if (!st.s1) {
    (ST.alertLog = ST.alertLog || []).push(`${it.i} d=${Math.round(d)} pos=${ST.demo ? Math.round(ST.demo.s) : ''}`);
    st.s1 = true; st.s2 = d <= near;
    if (over) warnTone(); else chime();
    say(phrase(it, d, kmh, lim, over));
    ST.lastWarn = now();
  } else if (!st.s2 && d <= near) {
    st.s2 = true;
    if (over) { warnTone(); say(`Reduce. ${it.k === 'tramo' && !it.end ? 'Velocidad media máxima' : 'Límite'} ${lim}.`); } else beepNear();
    ST.lastWarn = now();
  } else if (over && now() - ST.lastWarn > 3500) {
    warnTone(); ST.lastWarn = now();
  }
}
function passRadar(it, st) {
  st.passed = true;
  // su gemelo (el mismo radar en otra fuente o en el otro sentido) también queda atrás
  for (const o of ST.alerts.values()) if (!o.passed && o.it && o.it !== it && twins(o.it, it)) o.passed = true;
  if (ST.target && ST.target.it === it) ST.target = null;
  if (it.k === 'tramo' && !it.end && (it.e || it.L)) startTramo(it);
  else passTone();
}
function startTramo(it) {
  const L = it.L || dist(it.a, it.o, it.e[0], it.e[1]) * 1.1;
  ST.tramo = { it, t0: now(), d: 0, L, lastSay: now(), minEnd: Infinity, avg: ST.speed * 3.6, rem: L, vmax: null, over: false };
  chime();
  say(`Entras en el tramo. ${it.v ? `Velocidad media máxima ${it.v}` : 'Límite desconocido'}, durante ${km(L)}.`);
}
function tramoUpdate() {
  const T = ST.tramo;
  if (!T || !ST.pos) return;
  const el = (now() - T.t0) / 1000;
  const avg = el > 4 ? (T.d / el) * 3.6 : ST.speed * 3.6;
  const rem = T.it.e ? dist(ST.pos.lat, ST.pos.lon, T.it.e[0], T.it.e[1]) : Math.max(0, T.L - T.d);
  if (T.it.e) { T.minEnd = Math.min(T.minEnd, rem); if (T.minEnd < 70 && rem > T.minEnd + 35) return endTramo(avg); }
  else if (rem <= 0) return endTramo(avg);
  if (T.d > T.L * 1.35 + 400 || el > 2400) return endTramo(avg);
  const lim = T.it.v;
  let vmax = null;
  if (lim) { const tLeft = (T.d + rem) / (lim / 3.6) - el; vmax = tLeft > 0 ? (rem / tLeft) * 3.6 : Infinity; }
  Object.assign(T, { avg, rem, vmax, over: !!(lim && avg > lim + +S.tol && el > 8) });
  if (T.over && now() - T.lastSay > 40000) {
    T.lastSay = now();
    warnTone();
    say(`Media ${Math.round(avg)}. ${vmax != null && Number.isFinite(vmax) && vmax >= 30 ? 'Baja a ' + Math.floor(vmax / 5) * 5 : 'Reduce'}.`);
  }
}
function endTramo(avg) {
  const lim = ST.tramo.it.v;
  ST.tramo = null;
  passTone();
  say(`Fin del tramo. Media ${Math.round(avg)}${lim && avg > lim ? ', por encima del límite' : ''}.`);
}
function handleVig(it, lat, lon, h) {
  const last = ST.vigSeen.get(it.i);
  if (last && now() - last < 30 * 60e3) return;
  for (const [a, o] of [it.p[0], it.p[it.p.length - 1]]) {
    const d = dist(lat, lon, a, o);
    if (d < 400 && h != null && ST.speed > 3 && (d < 80 || angleDiff(h, bearing(lat, lon, a, o)) < 60)) {
      ST.vigSeen.set(it.i, now());
      const kmTxt = it.kf != null ? `, del kilómetro ${nf(it.kf, 0)} al ${nf(it.kt, 0)}` : '';
      ST.banner = { text: `${KINDS.vig.label} con radar móvil${it.r ? ' · ' + it.r : ''}${it.kf != null ? ` km ${nf(it.kf, 1)}–${nf(it.kt, 1)}` : ''}. ${KINDS.vig.mide}`, until: now() + 60000 };
      softTone();
      if (!ST.target || ST.target.d > 600) say(`Tramo de vigilancia con radar móvil${it.r ? ' en la ' + it.r : ''}${kmTxt}.`);
      return;
    }
  }
}

// límite que se aplica ahora
function currentLimit() {
  if (ST.tramo && ST.tramo.it.v) return { v: ST.tramo.it.v, src: 'Media máxima del tramo' };
  const t = ST.target;
  if (t && t.it.v) return { v: t.it.v, src: `En el radar${t.it.vs === 'o' ? ' (según OpenStreetMap)' : ''}`, osm: t.it.vs === 'o' };
  const r = ST.road;
  if (r && r.v && ST.pos && dist(r.lat, r.lon, ST.pos.lat, ST.pos.lon) < 400 && now() - r.t < 150000) {
    return { v: r.v, src: `${r.name ? r.name + ' · ' : ''}según OpenStreetMap`, osm: true, stale: dist(r.lat, r.lon, ST.pos.lat, ST.pos.lon) > 200 };
  }
  return null;
}

// límite de la vía (OpenStreetMap, vía Overpass)
let roadBusy = false;
async function maybeRoadQuery() {
  if (!S.via || !navigator.onLine || roadBusy || !ST.pos || ST.speed < 1) return;
  const p = ST.pos, q = ST.lastQ, t = Date.now();
  if (q && t - q.t < 12000) return;
  if (q && dist(q.lat, q.lon, p.lat, p.lon) < 120 && t - q.t < 60000 && (ST.heading == null || q.h == null || angleDiff(q.h, ST.heading) < 40)) return;
  roadBusy = true;
  ST.lastQ = { lat: p.lat, lon: p.lon, t, h: ST.heading };
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), 9000);
  try {
    const query = `[out:json][timeout:8];way[highway][~"^maxspeed(:forward|:backward)?$"~"."](around:25,${p.lat.toFixed(5)},${p.lon.toFixed(5)});out tags geom;`;
    const r = await fetch(OVERPASS[ST.ovIdx], { method: 'POST', body: 'data=' + encodeURIComponent(query), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    const w = pickWay(j.elements.filter((e) => e.type === 'way'), p.lat, p.lon, { heading: ST.heading, maxDist: 25 });
    ST.road = { v: w ? w.v : null, name: w ? (w.name || w.ref) : null, lat: p.lat, lon: p.lon, t: ST.now };
  } catch { ST.ovIdx = (ST.ovIdx + 1) % OVERPASS.length; } finally { clearTimeout(tm); roadBusy = false; }
}

// ---------- pantalla ----------
function setStatus(txt, lvl) { $('status').textContent = txt; $('gpsDot').className = 'dot ' + (lvl || ''); }
function render() {
  const kmh = ST.speed * 3.6;
  const lim = currentLimit();
  const shown = kmh < 3 ? 0 : Math.round(kmh);
  const over = lim && kmh > lim.v + +S.tol;
  $('speed').innerHTML = `${ST.pos ? shown : '–'}<small>km/h</small>`;
  $('speed').classList.toggle('over', !!over);
  const disc = $('disc');
  disc.textContent = lim ? lim.v : '?';
  disc.classList.toggle('unknown', !lim);
  disc.classList.toggle('stale', !!(lim && lim.stale));
  $('limitSrc').textContent = lim ? lim.src : (S.via ? 'Límite desconocido: mira la señal' : 'Límite de la vía desactivado');
  const vd = $('verdict');
  if (!ST.pos || !lim) { vd.textContent = ''; vd.className = 'verdict'; }
  else if (over) { vd.textContent = `Vas ${Math.round(kmh - lim.v)} km/h por encima: baja a ${lim.v}`; vd.className = 'verdict over'; }
  else { vd.textContent = 'Dentro del límite'; vd.className = 'verdict ok'; }

  let html = '';
  const T = ST.tramo;
  if (T) {
    const vmaxTxt = T.vmax == null ? '–' : !Number.isFinite(T.vmax) || T.vmax > 199 ? 'sin prisa' : Math.floor(T.vmax);
    html += `<div class="tramo${T.over ? ' over' : ''}"><h3>Dentro del tramo${T.it.r ? ' · ' + esc(T.it.r) : ''} · media máxima ${T.it.v || '?'} km/h</h3>
      <div class="avg"><b>${Math.round(T.avg)}</b><span>tu media, km/h</span></div>
      <div><b>${nf(T.rem / 1000, 1)}</b><span>km para salir</span></div>
      <div><b>${vmaxTxt}</b><span>puedes ir a, km/h</span></div></div>`;
  }
  if (ST.banner) html += `<div class="banner">${esc(ST.banner.text)}</div>`;
  const tg = ST.target;
  if (tg) {
    const it = tg.it;
    const lv = it.v;
    const danger = lv && kmh > lv + +S.tol;
    const pct = clamp((1 - tg.d / Math.max(tg.st.firstD, 1)) * 100, 0, 100);
    const where = [it.n, it.d ? 'sentido ' + it.d : ''].filter(Boolean).join(' · ') || 'Sin nombre';
    html += `<div class="card ${danger ? 'danger' : 'alert'}" style="margin-top:${T || ST.banner ? 12 : 0}px">
      <div class="row"><div class="badge k-${it.k}">${svg(it.k)}</div>
        <div style="min-width:0"><h2>${esc(label(it))}</h2><div class="where">${esc(where)}</div></div>
        <div class="dist">${shownDist(tg.d)}</div></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="mide">${esc(KINDS[it.k].mide)}</div>
      <div class="lim">${lv ? `<span class="mini">${lv}</span><span>${it.k === 'tramo' && !it.end ? 'Velocidad media máxima' : 'Límite en el radar'}${it.vs === 'o' ? ' (según OpenStreetMap)' : ''}${danger ? ` · <b style="color:var(--red)">vas a ${Math.round(kmh)}</b>` : ''}</span>` : '<span>Límite no publicado: mira la señal</span>'}</div>
    </div>`;
  } else if (!T) {
    html += `<div class="card idle"><b>${ST.pos ? 'Sin radares por delante' : 'Esperando al GPS…'}</b><span>${ST.pos ? (ST.ahead[0] ? `El siguiente, a ${nf(ST.ahead[0].d / 1000, 1)} km.` : 'Ninguno en los próximos 5 km de tu dirección.') : 'Sal a cielo abierto si tarda.'}</span></div>`;
  }
  $('cardWrap').innerHTML = html;

  const rest = [...ST.cands.slice(1), ...ST.ahead].slice(0, 3);
  $('next').innerHTML = rest.length ? `<h3>Después</h3><ul>${rest.map(({ it, d }) => `<li><div class="badge k-${it.k}" style="width:30px;height:30px;border-radius:7px">${svg(it.k)}</div><span class="nm">${esc(label(it))}${it.n ? ' · ' + esc(it.n) : ''}</span>${it.v ? `<span class="mini" style="width:30px;height:30px;font-size:12px;border-width:3px">${it.v}</span>` : ''}<span class="d">${nf(d / 1000, 1)} km</span></li>`).join('')}</ul>` : '';
  if (MAP && $('mapSheet').classList.contains('open')) updateMe();
}

let toastT = null;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, 4000); }

// ---------- mantener la pantalla encendida ----------
let WL = null;
async function wake() { try { if ('wakeLock' in navigator) WL = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ST.running) wake(); });

// ---------- arranque ----------
function unlockAudio() {
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); AC.resume(); } catch {}
  if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
}
function begin() {
  unlockAudio();
  ST.running = true;
  wake();
  $('startSheet').classList.remove('open');
  render();
  refreshData(false);
}
$('btnStart').addEventListener('click', () => { begin(); startGPS(); say('Avisador de radares activado.'); });
$('btnDemo').addEventListener('click', () => { begin(); startDemo(); });

// ---------- demostración ----------
let demoTimer = null;
async function startDemo() {
  const demo = await (await fetch('data/demo.json')).json();
  const pts = demo.coords;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
  const qs = new URLSearchParams(location.search);
  ST.demo = { pts, cum, s: +(qs.get('desde') || 0), simT: Date.now(), factor: +(qs.get('x') || 1), name: demo.name };
  if (qs.get('v')) $('demoSpeed').value = qs.get('v');
  $('demoSpeedVal').textContent = $('demoSpeed').value + ' km/h';
  $('demoBar').classList.add('on');
  toast(`Demostración: ${demo.name}. Cambia la velocidad con la barra.`);
  say(`Demostración. ${demo.name}.`);
  clearInterval(demoTimer);
  if (!qs.has('manual')) demoTimer = setInterval(stepDemo, 1000); // ?manual: pruebas paso a paso con __radaresPaso()
  stepDemo();
}
function stepDemo() {
  const D = ST.demo;
  if (!D) return;
  const v = +$('demoSpeed').value / 3.6;
  D.s += v * D.factor;
  D.simT += 1000 * D.factor;
  const total = D.cum[D.cum.length - 1];
  if (D.s >= total) { D.s = 0; ST.alerts.clear(); ST.tramo = null; ST.pos = null; ST.vigSeen.clear(); }
  let i = 1;
  while (i < D.cum.length - 1 && D.cum[i] < D.s) i++;
  const f = (D.s - D.cum[i - 1]) / Math.max(1e-6, D.cum[i] - D.cum[i - 1]);
  const [a1, o1] = D.pts[i - 1], [a2, o2] = D.pts[i];
  onPos({ lat: a1 + (a2 - a1) * f, lon: o1 + (o2 - o1) * f, acc: 5, spd: v, hdg: bearing(a1, o1, a2, o2), t: D.simT });
}
$('demoSpeed').addEventListener('input', () => { $('demoSpeedVal').textContent = $('demoSpeed').value + ' km/h'; });
$('demoStop').addEventListener('click', () => {
  clearInterval(demoTimer); ST.demo = null; $('demoBar').classList.remove('on');
  ST.pos = null; ST.alerts.clear(); ST.tramo = null; ST.target = null; ST.cands = []; ST.ahead = [];
  render();
  if (watchId == null) startGPS();
});

// ---------- botones ----------
function setMute(m) {
  ST.muted = m;
  if (m && 'speechSynthesis' in window) speechSynthesis.cancel();
  const b = $('btnMute');
  b.classList.toggle('on', m);
  b.querySelector('span').textContent = m ? 'Silencio' : 'Voz';
}
$('btnMute').addEventListener('click', () => setMute(!ST.muted));
$('btnRepeat').addEventListener('click', () => {
  unlockAudio();
  const kmh = ST.speed * 3.6;
  if (ST.target) { const it = ST.target.it; say(phrase(it, ST.target.d, kmh, it.v, it.v && kmh > it.v + +S.tol)); }
  else if (ST.tramo) say(`En el tramo. Media ${Math.round(ST.tramo.avg)}. Quedan ${km(ST.tramo.rem)}.`);
  else { const l = currentLimit(); say(`Sin radares por delante.${l ? ' Límite ' + l.v + '.' : ''}${ST.ahead[0] ? ' El siguiente, a ' + spokenDist(ST.ahead[0].d) + '.' : ''}`); }
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('.sheet').classList.remove('open')));
$('btnSettings').addEventListener('click', () => $('settingsSheet').classList.add('open'));
$('btnUpdate').addEventListener('click', () => refreshData(true));

// ---------- ajustes: interfaz ----------
function applyTheme() {
  const light = S.tema === 'light' || (S.tema === 'auto' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name=theme-color]').content = light ? '#f4f5f6' : '#0f1214';
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);
function buildSettings() {
  for (const name of ['antic', 'tol', 'tema']) {
    document.querySelectorAll(`input[name=${name}]`).forEach((r) => {
      r.checked = String(S[name]) === r.value;
      r.addEventListener('change', () => { S[name] = r.value; saveSettings(); if (name === 'tema') applyTheme(); render(); });
    });
  }
  for (const [id, key] of [['optVoz', 'voz'], ['optPitido', 'pitido'], ['optVia', 'via']]) {
    $(id).checked = !!S[key];
    $(id).addEventListener('change', () => { S[key] = $(id).checked; saveSettings(); render(); });
  }
  const fs = $('kindsSet');
  fs.insertAdjacentHTML('beforeend', Object.entries(KINDS).map(([k, d]) => `<label class="opt"><input type="checkbox" data-kind="${k}"${S.kinds[k] ? ' checked' : ''}><div class="badge k-${k}" style="width:36px;height:36px;border-radius:8px">${svg(k)}</div><span>${esc(d.label)}<small>${esc(d.mide)}</small></span></label>`).join(''));
  fs.querySelectorAll('input[data-kind]').forEach((c) => c.addEventListener('change', () => { S.kinds[c.dataset.kind] = c.checked; saveSettings(); }));
}

// ---------- mapa ----------
let MAP = null, LAYER = null, ME = null;
const KCOLOR = { fijo: '#1d5fbf', tramo: '#6a3fc1', semaforo: '#e2231a', remolque: '#ff8a00', movil: '#ff8a00', habitual: '#c27a00', vig: '#7c8791', aviso: '#9aa4ad' };
$('btnMap').addEventListener('click', () => {
  $('mapSheet').classList.add('open');
  if (!window.L) { toast('El mapa necesita conexión la primera vez.'); return; }
  if (!MAP) {
    MAP = L.map('map', { preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(MAP);
    LAYER = L.layerGroup().addTo(MAP);
    MAP.on('moveend', drawMarkers);
    MAP.setView(ST.pos ? [ST.pos.lat, ST.pos.lon] : [41.3874, 2.1686], 14);
  } else if (ST.pos) MAP.setView([ST.pos.lat, ST.pos.lon], MAP.getZoom());
  setTimeout(() => { MAP.invalidateSize(); drawMarkers(); updateMe(); }, 60);
});
function drawMarkers() {
  if (!MAP || !DATA) return;
  LAYER.clearLayers();
  if (MAP.getZoom() < 10) return;
  const b = MAP.getBounds().pad(0.2);
  for (const it of DATA.items) {
    if (!S.kinds[it.k]) continue;
    const c = KCOLOR[it.k];
    if (it.k === 'vig') {
      if (it.p.some(([a, o]) => b.contains([a, o]))) L.polyline(it.p, { color: c, weight: 5, opacity: 0.6, dashArray: '8 8' }).bindPopup(popup(it)).addTo(LAYER);
      continue;
    }
    if (!b.contains([it.a, it.o])) continue;
    if (it.e) L.polyline([[it.a, it.o], it.e], { color: c, weight: 4, opacity: 0.5 }).addTo(LAYER);
    L.circleMarker([it.a, it.o], { radius: 7, color: '#fff', weight: 2, fillColor: c, fillOpacity: 1 }).bindPopup(popup(it)).addTo(LAYER);
  }
}
function popup(it) {
  return `<b>${esc(label(it))}</b><br>${esc(it.n || '')}${it.d ? '<br>Sentido ' + esc(it.d) : ''}${it.v ? `<br>Límite ${it.v} km/h${it.vs === 'o' ? ' (OSM)' : ''}` : ''}${it.f ? `<br>Anunciado: ${esc(it.f)}${it.t && it.t !== it.f ? ' a ' + esc(it.t) : ''}` : ''}<br><span style="color:#666">${esc(KINDS[it.k].mide)}</span>`;
}
function updateMe() {
  if (!MAP || !ST.pos) return;
  const ll = [ST.pos.lat, ST.pos.lon];
  if (!ME) ME = L.circleMarker(ll, { radius: 12, color: '#0b1a2e', weight: 4, fillColor: '#00c2ff', fillOpacity: 1 }).bindTooltip('Estás aquí').addTo(MAP);
  else ME.setLatLng(ll);
}

// ---------- inicio ----------
applyTheme();
buildSettings();
render();
loadData().then(() => {
  const qs = new URLSearchParams(location.search);
  if (qs.has('demo')) { $('btnDemo').click(); }
}).catch(() => { $('dataInfo').textContent = 'No se han podido cargar los radares. Comprueba la conexión y vuelve a abrir la app.'; });
window.__radares = ST; // para depurar desde la consola
window.__radaresPaso = (n = 1) => { for (let i = 0; i < n; i++) stepDemo(); return ST.demo && Math.round(ST.demo.s); };
if (new URLSearchParams(location.search).has('mudo')) setMute(true); // pruebas sin sonido
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
