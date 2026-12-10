// Solaris controller: place -> sky -> system -> live result -> report. Owns state and wiring; the maths lives in the modules.
import { binMap, classifySky, maskFromBits, openMask, detectCircle } from './sky.js';
import { analyze, sensitivity, sizeForUse, DEFAULT_MONEY, verdict } from './analysis.js';
import { skyChart, cashChart } from './charts.js';
import { PhotoStage } from './photo.js';
import { realisticFisheye } from './demo.js';
import { STATES, STATE_BY_CODE } from './data/states.js';
import { CITIES } from './data/cities.js';
import { parseCoords, findCities, cityLabel, guessState, geocodeAddress, fetchNrel } from './geo.js';
import { resourceFor } from './resource.js';
import { buildReport, compassName } from './report.js';

const $ = (id) => document.getElementById(id);
const num = (id) => parseFloat($(id).value);
const fmt = (n, d = 0) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const money = (n) => (n < 0 ? '-$' : '$') + fmt(Math.abs(n));

const STORE_KEY = 'solaris.v3';
const SLIDER_FMT = {
  heading: (v) => `${compassName(v)} ${v}°`, sens: (v) => (v > 0 ? `+${v}` : `${v}`), cr: (v) => `${Math.round(v * 100)}%`, brush: (v) => `${v} px`,
  kwp: (v) => `${(+v).toFixed(1)} kW`, tilt: (v) => `${v}°`, azimuth: (v) => `${compassName(v)} ${v}°`,
  priceCents: (v) => `${(+v).toFixed(1)}¢ per kWh`, costPerW: (v) => `$${(+v).toFixed(2)} per W`, incentivePct: (v) => `${v}%`,
  annualUse: (v) => `${fmt(+v)} kWh`, exportPct: (v) => `${v}%`, usedAtHome: (v) => `${v}%`, escal: (v) => `${(+v).toFixed(1)}% a year`,
};
const STATE_DEFAULT_IDS = { priceCents: (s) => s.rate, costPerW: (s) => s.cost, exportPct: (s) => s.export, annualUse: (s) => s.use };
const PERSIST = ['heading', 'fov', 'proj', 'mirror', 'kwp', 'tilt', 'azimuth', 'priceCents', 'costPerW', 'incentivePct', 'annualUse', 'exportPct', 'usedAtHome', 'escal'];

const state = {
  loc: null,            // {lat, lon, state, label, source}
  nrel: null,           // live monthly sunshine when the network allows it
  touched: new Set(),   // money sliders the user has moved (kept when the state changes)
  img: null, geo: { cx: 0, cy: 0, r: 1 }, overrides: null, eff: null, map: null, cls: null,
  mask: openMask(), source: 'none', sourceLabel: '', headingTouched: false,
  last: null,           // last analysis context
};

// ------------------------------------------------------------------ small helpers
let toastTimer;
function toast(text) {
  const el = $('toast'); el.textContent = text; el.hidden = !text;
  clearTimeout(toastTimer); if (text) toastTimer = setTimeout(() => (el.hidden = true), 9000);
}
const timers = {};
function schedule(fn, ms) { clearTimeout(timers[fn.name]); timers[fn.name] = setTimeout(fn, ms); }

function showOutput(id) { const o = $('o-' + id); if (o) o.textContent = SLIDER_FMT[id] ? SLIDER_FMT[id](num(id)) : ''; }
function setSlider(id, value) { $(id).value = value; showOutput(id); }

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      v: Object.fromEntries(PERSIST.map((id) => [id, $(id).value])), loc: state.loc, touched: [...state.touched],
    }));
  } catch { /* storage may be unavailable */ }
}
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); if (!s) return null;
    for (const id of PERSIST) if (s.v?.[id] != null) $(id).value = s.v[id];
    state.touched = new Set(s.touched || []);
    return s.loc;
  } catch { return null; }
}

// ------------------------------------------------------------------ location
function stateRow() { return STATE_BY_CODE[state.loc?.state] ?? STATE_BY_CODE.GA; }

function applyStateDefaults(force = false) {
  const st = stateRow();
  for (const [id, pick] of Object.entries(STATE_DEFAULT_IDS)) if (force || !state.touched.has(id)) setSlider(id, pick(st));
  if (force) state.touched.clear();
}

function setLocation(loc) {
  state.loc = loc; state.nrel = null;
  $('state').value = loc.state;
  $('placeChip').textContent = `${loc.label} · ${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`;
  applyStateDefaults();
  save(); recompute();
  fetchNrel(loc.lat, loc.lon).then((n) => { if (state.loc === loc) { state.nrel = n; recompute(); } }).catch(() => { /* offline or blocked: keep the state estimate */ });
}

async function locate(q) {
  q = q.trim(); if (!q) return;
  const c = parseCoords(q);
  if (c) return setLocation({ ...c, state: guessState(c.lat, c.lon), label: 'Coordinates', source: 'coordinates entered' });
  const hits = findCities(q, 1);
  if (hits.length && !/\d/.test(q)) { const h = hits[0]; return setLocation({ lat: h.lat, lon: h.lon, state: h.state, label: cityLabel(h), source: 'city list' }); }
  toast('Looking up address...');
  try { const g = await geocodeAddress(q); toast(''); setLocation({ ...g, source: 'address search (OpenStreetMap)' }); }
  catch { toast("Couldn't look up that address from here. Pick a city, or paste coordinates (in Google Maps, right-click the spot and copy the numbers)."); }
}

$('searchForm').addEventListener('submit', (e) => { e.preventDefault(); locate($('q').value); });
$('gps').onclick = () => {
  if (!navigator.geolocation) return toast('Location is not available here. Search a city or paste coordinates.');
  navigator.geolocation.getCurrentPosition(
    (p) => setLocation({ lat: p.coords.latitude, lon: p.coords.longitude, state: guessState(p.coords.latitude, p.coords.longitude), label: 'My location', source: 'device location' }),
    () => toast('Location is not available here. Search a city or paste coordinates.'), { timeout: 8000 });
};
$('state').innerHTML = STATES.map((s) => `<option value="${s.code}">${s.name}</option>`).join('');
$('cityList').innerHTML = CITIES.map((c) => `<option value="${cityLabel(c)}"></option>`).join('');
$('state').onchange = () => { state.loc = { ...state.loc, state: $('state').value }; applyStateDefaults(); save(); recompute(); };
$('stateDefaults').onclick = () => { applyStateDefaults(true); save(); recompute(); };

// ------------------------------------------------------------------ inputs -> model
const money_ = () => ({
  ...DEFAULT_MONEY, costPerW: num('costPerW'), incentivePct: num('incentivePct'), priceCents: num('priceCents'), exportPct: num('exportPct'),
  usedAtHome: num('usedAtHome') / 100, annualUse: num('annualUse'), escal: num('escal') / 100, sysEff: 0.84,
});
const siteModel = () => ({ lat: state.loc.lat, lon: state.loc.lon, ...resourceFor(state.loc.state, state.loc.lat, state.loc.lon, state.nrel) });
const lensOpts = () => ({ ...state.geo, heading: num('heading') || 0, projection: $('proj').value, fov: num('fov'), mirror: $('mirror').value === '1' });

// ------------------------------------------------------------------ photo pipeline
/** Heavy step: pixel->bin map and classification. Run when geometry, lens or threshold change (debounced). */
function rebuild() {
  const im = state.img;
  if (!im) { state.mask = openMask(); recompute(); return; }
  const o = { ...lensOpts(), sensitivity: num('sens') };
  state.map = binMap(im.w, im.h, o);
  state.cls = classifySky(im.data, im.w, im.h, { ...o, map: state.map });
  state.eff = state.cls.bits;
  const ov = state.overrides;
  for (let k = 0; k < ov.length; k++) if (ov[k]) state.eff[k] = ov[k] === 1 ? 1 : 0;
  stage.paintBits = { overrides: ov, bits: state.eff, map: state.map, w: im.w, h: im.h };
  stage.geo = state.geo; stage.heading = o.heading;
  stage.setTint(state.eff, state.map); stage.draw();
  recompute();
}

/** Light step: mask -> analysis -> DOM. */
function recompute() {
  if (!state.loc) return;
  const im = state.img;
  let quality = null;
  if (im && state.eff) {
    state.mask = maskFromBits(state.eff, im.w, im.h, { map: state.map });
    const g = state.geo;
    quality = { ...state.cls, clipped: g.cx - g.r < -2 || g.cy - g.r < -2 || g.cx + g.r > im.w + 2 || g.cy + g.r > im.h + 2 };
  } else state.mask = openMask();
  const measured = state.source === 'photo' || state.source === 'sample';
  const m = money_(), site = siteModel(), kWp = num('kwp');
  const p = { site, mask: state.mask, measured, tilt: num('tilt'), azimuth: num('azimuth'), kWp, sysEff: m.sysEff, money: m };
  const r = analyze(p);

  const flags = [];
  if (state.source === 'demo') flags.push({ level: 'warn', text: 'Simulated sky. Add a real photo for a real result.' });
  if (state.source === 'none') flags.push({ level: 'warn', text: 'No sky photo, so shading is assumed to be zero.' });
  if (measured && r.loss > 0.25) flags.push({ level: 'block', text: `Shading costs ${(r.loss * 100).toFixed(0)}% of the energy. Try another spot, tree work or module-level electronics.` });
  const v = verdict(r.e50, r.e90, flags);
  state.last = { p, r, v, flags, quality, measured, site, m };
  render();
}

function render() {
  const { p, r, v, flags, quality, measured, m } = state.last, st = stateRow();
  const vs = { GO: 'go', MAYBE: 'maybe', 'NO-GO': 'stop' }[v.label];
  $('vWord').textContent = v.label; $('vReason').textContent = v.reason; $('verdict').dataset.state = vs;
  $('sumVerdict').textContent = v.label; $('sumVerdict').dataset.state = vs;
  const pay = r.e50.payback == null ? `${m.years}+ yr` : `${r.e50.payback.toFixed(1)} yr`;
  $('sumKwh').textContent = `${fmt(r.p50)} kWh/yr`; $('sumPay').textContent = `${pay} payback`;
  $('stKwh').innerHTML = `${fmt(r.p50)}<small>kWh</small>`;
  $('stPay').innerHTML = r.e50.payback == null ? `${m.years}+<small>years</small>` : `${r.e50.payback.toFixed(1)}<small>years</small>`;
  $('stSave').textContent = money(r.e50.netSavings);
  $('stCover').innerHTML = `${Math.round(r.coverage * 100)}<small>%</small>`;
  $('cash').innerHTML = cashChart(r.e50.cum, r.e90.cum, r.e50.payback, r.e90.payback);
  $('flags').innerHTML = flags.map((f) => `<div class="flag">${f.text}</div>`).join('');

  const sc = skyChart({ mask: state.mask, lat: p.site.lat, lon: p.site.lon, panel: { tilt: p.tilt, az: p.azimuth } });
  $('skyWrap').innerHTML = sc.svg; skyPoints = sc;
  $('photoEmpty').hidden = !!state.img;
  $('resSource').textContent = `Sunshine: ${p.site.source}`;
  void st;

  const best = $('bestAngle');
  if (r.bestGain > 0.01) { best.hidden = false; best.textContent = `Use best angle (+${(r.bestGain * 100).toFixed(1)}%)`; } else best.hidden = true;

  const issues = [];
  if (state.sourceLabel) issues.push(`<span class="issue good">${state.sourceLabel}</span>`);
  if (measured || state.source === 'demo') issues.push(`<span class="issue good">Shading loss ${(r.loss * 100).toFixed(1)}%</span>`);
  if (quality?.clipped) issues.push('<span class="issue">Lens circle is cut off by the frame</span>');
  if (quality?.uniform) issues.push('<span class="issue">Sky and obstructions look alike</span>');
  else if (quality && quality.separability < 0.5) issues.push('<span class="issue">Sky is hard to separate: paint corrections</span>');
  if (quality && quality.saturated > 0.12) issues.push('<span class="issue">Over-exposed photo</span>');
  if (state.source === 'photo' && !state.headingTouched) issues.push('<span class="issue">Set which way the top of the photo points</span>');
  $('issues').innerHTML = issues.join('');
  void measured;
}

// ------------------------------------------------------------------ sky chart hover
let skyPoints = null;
$('skyWrap').addEventListener('pointermove', skyHover);
$('skyWrap').addEventListener('click', skyHover);
function skyHover(e) {
  const svg = $('skyWrap').querySelector('svg'); if (!svg || !skyPoints) return;
  const b = svg.getBoundingClientRect(), k = skyPoints.size / b.width, x = (e.clientX - b.left) * k, y = (e.clientY - b.top) * k;
  let best = null, bd = 16;
  for (const q of skyPoints.points) { const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = q; } }
  svg.querySelector('.sc-focus')?.remove();
  if (!best) return;
  svg.insertAdjacentHTML('beforeend', `<circle class="sc-focus" cx="${best.x.toFixed(1)}" cy="${best.y.toFixed(1)}" r="8"/>`);
  $('skyReadout').textContent = best.text;
}

// ------------------------------------------------------------------ loading images
function toCanvas(drawable, w, h) {
  const s = Math.min(1, 900 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d', { willReadFrequently: true }).drawImage(drawable, 0, 0, c.width, c.height);
  return c;
}
function useCanvas(c, source, label) {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  state.img = { canvas: c, data: d.data, w: c.width, h: c.height };
  state.overrides = new Uint8Array(c.width * c.height);
  state.source = source; state.sourceLabel = label;
  state.geo = detectCircle(d.data, c.width, c.height); syncCircleSlider();
  stage.setImage(c);
  rebuild();
}
function syncCircleSlider() { if (state.img) setSlider('cr', state.geo.r / Math.min(state.img.w, state.img.h)); }
function resetLens() { setSlider('heading', 0); $('fov').value = '180'; $('proj').value = 'equidistant'; $('mirror').value = '1'; state.headingTouched = true; }

function loadFile(file) {
  const url = URL.createObjectURL(file), im = new Image();
  im.onload = () => { state.headingTouched = false; useCanvas(toCanvas(im, im.naturalWidth, im.naturalHeight), 'photo', 'Your photo'); URL.revokeObjectURL(url); };
  im.onerror = () => { toast('That file could not be read as an image. Try a JPEG or PNG.'); URL.revokeObjectURL(url); };
  im.src = url;
}
function loadSample() {
  const im = new Image();
  im.onload = () => { resetLens(); useCanvas(toCanvas(im, im.naturalWidth, im.naturalHeight), 'sample', 'Real photo: redwood canopy (S.B. Weiss, CC BY 2.5)'); };
  im.onerror = () => toast('The sample photo could not be loaded.');
  im.src = 'assets/sample-canopy.png';
}
function loadDemo() {
  const img = realisticFisheye(480, [
    { az0: 195, az1: 285, el: 38 },  // tree line to the south-west
    { az0: 62, az1: 108, el: 21 },   // neighbouring roof to the east
    { az0: 305, az1: 330, el: 14 },  // chimney to the north-west
  ], { skyLevel: 215, seed: 7, noise: 6 });
  const c = document.createElement('canvas'); c.width = img.w; c.height = img.h;
  c.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  resetLens(); useCanvas(c, 'demo', 'Demo sky (simulated)');
}

// ------------------------------------------------------------------ stage + tools
const stage = new PhotoStage($('photo'), {
  onGeometry(geo, final) { state.geo = geo; syncCircleSlider(); if (final) rebuild(); },
  onPaint() { schedule(recompute, 160); },
  onPaintEnd() { recompute(); },
});
function setTool(t) {
  stage.tool = t; stage.draw();
  document.querySelectorAll('.tool[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
}
document.querySelectorAll('.tool[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('clearMarks').onclick = () => { if (state.overrides) { state.overrides.fill(0); rebuild(); } };
$('brush').oninput = (e) => { stage.brush = +e.target.value; };
$('tint').onchange = (e) => { stage.showTint = e.target.checked; stage.draw(); };
$('auto').onclick = () => { if (!state.img) return; state.geo = detectCircle(state.img.data, state.img.w, state.img.h); syncCircleSlider(); rebuild(); };
$('cr').oninput = (e) => {
  if (!state.img) return;
  state.geo = { ...state.geo, r: +e.target.value * Math.min(state.img.w, state.img.h) };
  stage.geo = state.geo; stage.draw(); schedule(rebuild, 140);
};
$('file').onchange = (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; };
$('sample').onclick = loadSample; $('demo').onclick = loadDemo;
$('open').onclick = () => { state.img = null; state.eff = null; state.cls = null; state.source = 'none'; state.sourceLabel = ''; stage.img = null; stage.draw(); rebuild(); };
['dragover', 'drop'].forEach((ev) => $('photo').parentElement.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' && e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); }));
$('compass').onclick = async () => {
  try { if (window.DeviceOrientationEvent?.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch { /* ignore */ }
  const before = $('heading').value;
  const once = (e) => {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? (360 - e.alpha) % 360 : null);
    if (h != null) { setSlider('heading', Math.round(h) % 360); state.headingTouched = true; schedule(rebuild, 60); }
    window.removeEventListener('deviceorientationabsolute', once, true); window.removeEventListener('deviceorientation', once, true);
  };
  window.addEventListener('deviceorientationabsolute', once, true); window.addEventListener('deviceorientation', once, true);
  setTimeout(() => { if ($('heading').value === before) toast('Compass not available here. Read the bearing from your phone and set the slider.'); }, 2000);
};

// ------------------------------------------------------------------ sliders and quick actions
const LENS_IDS = new Set(['heading', 'fov', 'proj', 'mirror', 'sens']);
document.querySelectorAll('input[type=range]:not(#cr):not(#brush), select#fov, select#proj, select#mirror').forEach((el) => {
  el.addEventListener('input', () => {
    showOutput(el.id);
    if (STATE_DEFAULT_IDS[el.id]) state.touched.add(el.id);
    if (el.id === 'heading') state.headingTouched = true;
    if (el.id === 'heading' || el.id === 'fov') { stage.heading = num('heading') || 0; stage.draw(); }
    save();
    schedule(LENS_IDS.has(el.id) ? rebuild : recompute, LENS_IDS.has(el.id) ? 120 : 30);
  });
});
$('matchUse').onclick = () => {
  if (!state.last) return;
  const kw = Math.min(20, Math.max(1, sizeForUse(num('annualUse'), state.last.r.specificYield, 1)));
  setSlider('kwp', Math.round(kw * 10) / 10); save(); recompute();
};
$('bestAngle').onclick = () => {
  const b = state.last?.r.best; if (!b) return;
  setSlider('tilt', b.tilt); setSlider('azimuth', b.azimuth); save(); recompute();
};

// ------------------------------------------------------------------ report
function photoSnapshot() {
  if (!state.img) return null;
  const c = document.createElement('canvas'); c.width = state.img.w; c.height = state.img.h;
  const g = c.getContext('2d'); g.drawImage(state.img.canvas, 0, 0);
  if (stage.overlay) g.drawImage(stage.overlay, 0, 0);
  return c.toDataURL('image/jpeg', 0.82);
}
function openReport() {
  if (!state.last) return;
  const { p, r, v, flags, measured, m, site } = state.last;
  const sens = sensitivity(p, r);
  const lens = `${num('fov')}° ${$('proj').value}${$('mirror').value === '0' ? ', mirrored' : ''}`;
  $('reportDoc').innerHTML = buildReport({
    r, v, flags, measured, money: m, site, sens, lens, touched: state.touched, loc: state.loc, state: stateRow(),
    panel: { tilt: p.tilt, az: p.azimuth }, kWp: p.kWp, photoUrl: photoSnapshot(),
    skySvg: skyChart({ mask: state.mask, lat: site.lat, lon: site.lon, panel: { tilt: p.tilt, az: p.azimuth } }).svg,
    date: new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
    sourceLabel: state.sourceLabel || 'no photo',
  });
  document.body.dataset.view = 'report'; window.scrollTo(0, 0);
}
function closeReport() { document.body.dataset.view = 'plan'; window.scrollTo(0, 0); requestAnimationFrame(() => { stage.fit(); stage.draw(); }); }
$('openReport').onclick = openReport; $('openReport2').onclick = openReport; $('backPlan').onclick = closeReport;
$('summary').onclick = () => $('readout').scrollIntoView({ behavior: 'smooth' });
$('print').onclick = () => { try { window.print(); } catch { /* blocked in a sandbox */ } toast('If nothing opened, printing is blocked in this view. Use your browser menu, or take a screenshot.'); };
window.addEventListener('resize', () => { stage.fit(); stage.draw(); });

// ------------------------------------------------------------------ boot
const saved = restore();
for (const id of Object.keys(SLIDER_FMT)) if ($(id)) showOutput(id);
setTool('circle');
const atlanta = CITIES.find((c) => c.name === 'Atlanta');
const start = saved || { lat: atlanta.lat, lon: atlanta.lon, state: 'GA', label: 'Atlanta, GA', source: 'city list' };
$('state').value = start.state;
setLocation(start);
loadDemo();
