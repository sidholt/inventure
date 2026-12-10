// Solaris controller: owns state, wires inputs, runs the pipeline photo -> mask -> energy -> money, renders the readout.
import { binMap, classifySky, maskFromBits, openMask, detectCircle, skyViewFactor } from './sky.js';
import { PRESETS, ghiFromAnnual, monthlyTemps, monthlyEnergy, bestOrientation, uncertainty } from './yield.js';
import { DEFAULT_FIN, evaluate, verdict } from './finance.js';
import { skyChart, monthlyBars, shadeCalendar, cashChart, rangeBar } from './charts.js';
import { PhotoStage } from './photo.js';
import { realisticFisheye } from './demo.js';

const $ = (id) => document.getElementById(id);
const num = (id) => parseFloat($(id).value);
const fmt = (n, d = 0) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const money = (n) => (n < 0 ? '-$' : '$') + fmt(Math.abs(n));

const FIN_IDS = ['costPerW', 'incentivePct', 'rate', 'exportRate', 'selfCons', 'escal', 'degr', 'omPerKw', 'discount', 'years'];
const SAVED = ['siteName', 'preset', 'lat', 'lon', 'ghiAnnual', 'tilt', 'azimuth', 'kwp', 'sysEff', 'fov', 'proj', 'mirror', ...FIN_IDS];
const STORE_KEY = 'solaris.v2';

const state = {
  img: null,            // {canvas, data, w, h}
  geo: { cx: 0, cy: 0, r: 1 },
  overrides: null,      // Uint8Array w*h: 1 sky, 2 obstruction (hand-painted)
  eff: null, map: null, cls: null,
  mask: openMask(),
  source: 'none',       // none | photo | demo | sample
  sourceLabel: '',
  headingTouched: false,
};

// ------------------------------------------------------------------ messages
let toastTimer;
function toast(text) {
  const el = $('toast'); el.textContent = text; el.hidden = !text;
  clearTimeout(toastTimer); if (text) toastTimer = setTimeout(() => (el.hidden = true), 9000);
}

// ------------------------------------------------------------------ persistence (best effort)
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(SAVED.map((id) => [id, $(id).value])))); } catch { /* sandboxed */ } }
function restore() {
  try { const s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); for (const id of SAVED) if (s[id] != null && $(id)) $(id).value = s[id]; } catch { /* ignore */ }
}

// ------------------------------------------------------------------ site model
function applyPreset() {
  const v = $('preset').value;
  document.body.classList.toggle('custom', v === 'custom');
  if (v !== 'custom') { $('lat').value = PRESETS[v].lat; $('lon').value = PRESETS[v].lon; }
}
function siteModel() {
  const v = $('preset').value, lat = num('lat'), lon = num('lon');
  if (v !== 'custom') { const p = PRESETS[v]; return { lat, lon, ghi: p.ghi, temps: monthlyTemps(lat, p.tAnnual, p.tAmp) }; }
  return { lat, lon, ghi: ghiFromAnnual(lat, lon, num('ghiAnnual')), temps: monthlyTemps(lat, 15, 10) };
}

// ------------------------------------------------------------------ photo pipeline
const lensOpts = () => ({
  ...state.geo, heading: num('heading') || 0, projection: $('proj').value, fov: num('fov'), mirror: $('mirror').value === '1',
});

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

/** Light step: bits -> sky mask -> energy -> money -> DOM. */
function recompute() {
  const im = state.img, site = siteModel();
  const panel = { tilt: num('tilt'), az: num('azimuth') }, kWp = num('kwp');
  let quality = null;
  if (im && state.eff) {
    state.mask = maskFromBits(state.eff, im.w, im.h, { map: state.map });
    quality = state.cls && {
      ...state.cls, unknownFrac: state.mask.unknownFrac,
      clipped: state.geo.cx - state.geo.r < -2 || state.geo.cy - state.geo.r < -2 || state.geo.cx + state.geo.r > im.w + 2 || state.geo.cy + state.geo.r > im.h + 2,
    };
  } else state.mask = openMask();
  const measured = state.source === 'photo' || state.source === 'sample';

  const common = { ...site, tilt: panel.tilt, azimuth: panel.az, kWp, sysEff: num('sysEff') };
  const shaded = monthlyEnergy({ ...common, mask: state.mask }), open = monthlyEnergy(common);
  const loss = 1 - shaded.annual / open.annual, svf = skyViewFactor(state.mask);
  const sigma = uncertainty(measured), p50kwh = shaded.annual, p90kwh = p50kwh * (1 - 1.2816 * sigma);
  const f = Object.fromEntries(FIN_IDS.map((id) => [id, num(id)]));
  Object.assign(f, { omInflation: DEFAULT_FIN.omInflation, invYear: DEFAULT_FIN.invYear, invCostPerW: DEFAULT_FIN.invCostPerW });
  const e50 = evaluate(kWp, p50kwh, f), e90 = evaluate(kWp, p90kwh, f);

  // advice
  const flags = [];
  if (!measured && state.source !== 'demo') flags.push({ level: 'warn', text: 'No sky photo: shading is assumed zero and the P90 range is wider. Add a photo to tighten it.' });
  if (state.source === 'demo') flags.push({ level: 'warn', text: 'This result uses the simulated demo sky, not a measurement.' });
  if (measured && loss > 0.25) flags.push({ level: 'block', text: `Shading costs ${(loss * 100).toFixed(0)}% of the energy. Look at another roof face, tree work or module-level power electronics before committing.` });
  if (f.selfCons < 0.4) flags.push({ level: 'warn', text: 'Low self-consumption: the value rests on the export rate. Confirm the utility buyback terms.' });
  const best = bestOrientation({ ...common, mask: state.mask }), gain = best.annual / shaded.annual - 1;
  const sug = $('suggest');
  if (gain > 0.03) {
    sug.hidden = false;
    sug.innerHTML = `<span>With this sky, <b>${best.tilt}° tilt facing ${best.azimuth}°</b> would yield <b>${(gain * 100).toFixed(1)}% more</b> than the current ${panel.tilt}° / ${panel.az}°.</span><button type="button" class="mini" id="applyBest">Apply</button>`;
    $('applyBest').onclick = () => { $('tilt').value = best.tilt; $('azimuth').value = best.azimuth; save(); recompute(); };
  } else sug.hidden = true;
  flags.push({ level: 'info', text: 'Confirm roof structure, main panel capacity, utility interconnection and local permit or HOA rules before quoting.' });
  const v = verdict(e50, e90, flags);

  render({ site, panel, kWp, f, shaded, open, loss, svf, sigma, p50kwh, p90kwh, e50, e90, flags, v, quality, measured });
}

function render(r) {
  const vs = { GO: 'go', MAYBE: 'maybe', 'NO-GO': 'stop' }[r.v.label];
  $('vWord').textContent = r.v.label; $('vReason').textContent = r.v.reason;
  $('verdict').dataset.state = vs;
  $('vNpv50').textContent = money(r.e50.npv); $('vNpv90').textContent = money(r.e90.npv);
  $('roSite').textContent = $('siteName').value;
  const sv = $('sumVerdict'); sv.textContent = r.v.label; sv.dataset.state = vs;
  $('sumKwh').textContent = `${fmt(r.p50kwh)} kWh/yr`;
  $('sumPay').textContent = r.e50.payback == null ? `payback over ${r.f.years} yr` : `${r.e50.payback.toFixed(1)} yr payback`;

  $('rangeBar').innerHTML = rangeBar(r.open.annual, r.p50kwh, r.p90kwh);
  const row = (label, value, sub) => `<tr><th scope="row">${label}</th><td>${value}${sub ? `<span class="sub">${sub}</span>` : ''}</td></tr>`;
  const pay = (e) => (e.payback == null ? `over ${r.f.years} yr` : `${e.payback.toFixed(1)} yr`);
  $('ledger').innerHTML = [
    '<tr class="grp"><th colspan="2">Energy</th></tr>',
    row('Year one, expected (P50)', `${fmt(r.p50kwh)} kWh`, `±${(r.sigma * 100).toFixed(0)}% one sigma`),
    row('Year one, conservative (P90)', `${fmt(r.p90kwh)} kWh`),
    row('Specific yield', `${fmt(r.p50kwh / r.kWp)} kWh/kW`),
    row('Shading loss', `${(r.loss * 100).toFixed(1)}%`, `sky view ${(r.svf * 100).toFixed(0)}%`),
    '<tr class="grp"><th colspan="2">Economics</th></tr>',
    row('Net up-front cost', money(r.e50.capex)),
    row('Payback at P50', pay(r.e50), `at P90: ${pay(r.e90)}`),
    row(`NPV at ${(r.f.discount * 100).toFixed(1)}%`, money(r.e50.npv)),
    row('IRR', r.e50.irr == null ? 'n/a' : `${(r.e50.irr * 100).toFixed(1)}%`),
    row('Cost of energy, levelised', `$${r.e50.lcoe.toFixed(3)}/kWh`, `retail $${r.f.rate.toFixed(3)}`),
    row(`${r.f.years}-year net savings`, money(r.e50.netSavings)),
  ].join('');
  $('monthly').innerHTML = monthlyBars(r.open.monthly, r.shaded.monthly);
  $('calendar').innerHTML = shadeCalendar(state.mask, r.site.lat, r.site.lon);
  $('cash').innerHTML = cashChart(r.e50.cum, r.e90.cum, r.e50.payback, r.e90.payback);
  $('flags').innerHTML = r.flags.map((x) => `<div class="flag ${x.level === 'info' ? '' : 'warn'}">${x.text}</div>`).join('');

  const sc = skyChart({ mask: state.mask, lat: r.site.lat, lon: r.site.lon, panel: r.panel });
  $('skyWrap').innerHTML = sc.svg; skyPoints = sc;
  $('sensOut').textContent = state.cls ? `Automatic (Otsu ${state.cls.otsu}), offset ${num('sens') > 0 ? '+' : ''}${num('sens')}` : 'Automatic';
  $('sourceName').textContent = state.sourceLabel;
  $('photoEmpty').hidden = !!state.img;
  $('tint').parentElement.style.visibility = state.img ? 'visible' : 'hidden';
  renderChecks(r);
}

function renderChecks(r) {
  const c = [], q = r.quality, add = (level, title, text) => c.push(`<div class="check ${level}"><b>${{ ok: 'OK', warn: 'Check', fail: 'Fix' }[level]}</b><span><strong>${title}</strong> ${text}</span></div>`);
  if (state.source === 'demo') add('warn', 'Simulated sky.', 'The demo image is generated, so nothing here is a measurement.');
  if (state.source === 'sample') add('warn', 'Forest canopy sample.', 'A real hemispherical photo (S.B. Weiss, CC BY 2.5, via Wikimedia Commons), not a roof. Heading and lens are assumed.');
  if (!q) { add('warn', 'No photo.', 'Shading is assumed zero.'); $('checks').innerHTML = c.join(''); return; }
  add(q.clipped ? 'fail' : 'ok', 'Lens circle', q.clipped ? 'extends past the frame, so the horizon on that side is cut off. Move the circle inside the photo or retake it with the lens centred.' : 'fits inside the frame.');
  if (q.uniform) add('warn', 'Sky and obstructions', 'could not be told apart. The photo is treated as all sky (bright) or all blocked (dark). Paint corrections or retake it.');
  else add(q.separability >= 0.6 ? 'ok' : 'warn', 'Sky and obstructions', q.separability >= 0.6 ? `separate cleanly (${(q.separability * 100).toFixed(0)}%).` : `overlap in brightness (${(q.separability * 100).toFixed(0)}%). Review the red tint and paint corrections.`);
  if (q.saturated > 0.12) add('warn', 'Exposure', `${(q.saturated * 100).toFixed(0)}% of the sky is blown out. Glare enlarges the sky; retake with lower exposure or shade the sun.`);
  if (state.source === 'photo' && !state.headingTouched) add('warn', 'Heading', 'has not been set. Every azimuth depends on which way the top of the photo points.');
  if (state.source === 'photo' && num('fov') === 180) add('warn', 'Lens field of view', 'is set to 180°. Many clip-on lenses are wider; check the spec.');
  if (state.overrides) { let n = 0; const ov = state.overrides; for (let k = 0; k < ov.length; k++) if (ov[k]) n++; if (n) add('ok', 'Corrections', `${(n / (Math.PI * state.geo.r ** 2) * 100).toFixed(1)}% of the lens area was hand-marked.`); }
  $('checks').innerHTML = c.join('');
}

// ------------------------------------------------------------------ sky chart hover
let skyPoints = null;
$('skyWrap').addEventListener('pointermove', skyHover);
$('skyWrap').addEventListener('click', skyHover);
function skyHover(e) {
  const svg = $('skyWrap').querySelector('svg'); if (!svg || !skyPoints) return;
  const b = svg.getBoundingClientRect(), k = skyPoints.size / b.width, x = (e.clientX - b.left) * k, y = (e.clientY - b.top) * k;
  let best = null, bd = 16;
  for (const p of skyPoints.points) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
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
  const g = c.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, c.width, c.height);
  state.img = { canvas: c, data: d.data, w: c.width, h: c.height };
  state.overrides = new Uint8Array(c.width * c.height);
  state.source = source; state.sourceLabel = label;
  state.geo = detectCircle(d.data, c.width, c.height); syncCircleSlider();
  stage.setImage(c);
  rebuild();
}
function syncCircleSlider() { if (state.img) $('cr').value = state.geo.r / Math.min(state.img.w, state.img.h); }

function loadFile(file) {
  const url = URL.createObjectURL(file), im = new Image();
  im.onload = () => { state.headingTouched = false; useCanvas(toCanvas(im, im.naturalWidth, im.naturalHeight), 'photo', file.name || 'photo'); URL.revokeObjectURL(url); };
  im.onerror = () => { toast('That file could not be read as an image. Try a JPEG or PNG.'); URL.revokeObjectURL(url); };
  im.src = url;
}
function resetLens() { $('heading').value = 0; $('fov').value = '180'; $('proj').value = 'equidistant'; $('mirror').value = '1'; state.headingTouched = true; }
function loadSample() {
  const im = new Image();
  im.onload = () => { resetLens(); useCanvas(toCanvas(im, im.naturalWidth, im.naturalHeight), 'sample', 'Real sample: redwood canopy'); };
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
  resetLens();
  useCanvas(c, 'demo', 'Demo sky (simulated)');
}

// ------------------------------------------------------------------ stage + tools
const stage = new PhotoStage($('photo'), {
  onGeometry(geo, final) { state.geo = geo; syncCircleSlider(); if (final) rebuild(); },
  onPaint() { schedule(recompute, 160); },
  onPaintEnd() { recompute(); },
});
const HINTS = {
  circle: 'Drag the photo to centre the circle on the lens image, drag the white dot (or scroll) to resize. The white edge should sit on the edge of the lens image.',
  obstruct: 'Paint over anything that blocks the sun but was read as sky: bright walls, glare, pale roofs. Red shows what counts as obstruction.',
  sky: 'Paint over sky that was read as obstruction: dark cloud, haze, or thin branches you want treated as open.',
};
function setTool(t) {
  stage.tool = t; stage.draw();
  document.querySelectorAll('.tool[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  $('toolHint').textContent = HINTS[t];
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
$('open').onclick = () => { state.img = null; state.eff = null; state.cls = null; state.source = 'none'; state.sourceLabel = 'No photo'; stage.img = null; stage.draw(); rebuild(); };
['dragover', 'drop'].forEach((ev) => $('photo').parentElement.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' && e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); }));

$('compass').onclick = async () => {
  try { if (window.DeviceOrientationEvent?.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch { /* ignore */ }
  const before = $('heading').value;
  const once = (e) => {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? (360 - e.alpha) % 360 : null);
    if (h != null) { $('heading').value = Math.round(h); state.headingTouched = true; schedule(rebuild, 60); }
    window.removeEventListener('deviceorientationabsolute', once, true); window.removeEventListener('deviceorientation', once, true);
  };
  window.addEventListener('deviceorientationabsolute', once, true); window.addEventListener('deviceorientation', once, true);
  setTimeout(() => { if ($('heading').value === before) toast('Compass not available here. Read the bearing from your phone compass and type it into Image-top heading.'); }, 2000);
};

// ------------------------------------------------------------------ generic wiring
const timers = {};
function schedule(fn, ms) { clearTimeout(timers[fn.name]); timers[fn.name] = setTimeout(fn, ms); }
const LENS_IDS = new Set(['heading', 'fov', 'proj', 'mirror', 'sens']);
document.querySelectorAll('input:not([type=file]):not([type=checkbox]):not(#cr):not(#brush),select').forEach((el) => {
  el.addEventListener('input', () => {
    if (el.id === 'preset') applyPreset();
    if (el.id === 'heading') state.headingTouched = true;
    if (el.id === 'heading' || el.id === 'fov') { stage.heading = num('heading') || 0; stage.draw(); }
    save();
    schedule(LENS_IDS.has(el.id) ? rebuild : recompute, 120);
  });
});

document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
$('summary').onclick = () => setView('result');
function setView(v) {
  document.body.dataset.view = v;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  window.scrollTo(0, 0);
  if (v === 'survey') requestAnimationFrame(() => { stage.fit(); stage.draw(); });
}
$('print').onclick = () => { try { window.print(); } catch { /* blocked in sandbox */ } toast('If nothing opened, printing is blocked in this view. Use the browser menu to print, or take a screenshot.'); };
window.addEventListener('resize', () => { stage.fit(); stage.draw(); });

// ------------------------------------------------------------------ boot
FIN_IDS.forEach((id) => ($(id).value = DEFAULT_FIN[id]));
restore();
applyPreset();
setTool('circle');
loadDemo();
