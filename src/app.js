import { KLEIN_DOY, sampleDay } from './solar.js';
import { buildSkyMask, openMask, detectCircle, syntheticFisheye, skyViewFactor, maskTransmission, AZ_BINS, EL_BINS } from './sky.js';
import { PRESETS, ghiFromAnnual, monthlyTemps, monthlyEnergy, bestOrientation, uncertainty } from './yield.js';
import { DEFAULT_FIN, evaluate, verdict } from './finance.js';

const $ = (id) => document.getElementById(id);
const MONTHS = 'JFMAMJJASOND'.split('');
const state = { img: null, mask: openMask(), sky: 'none' }; // sky: none | photo | demo

// ---------- inputs ----------
const FIN_IDS = ['costPerW', 'incentivePct', 'rate', 'exportRate', 'selfCons', 'escal', 'degr', 'omPerKw', 'discount', 'years'];
FIN_IDS.forEach((id) => ($(id).value = DEFAULT_FIN[id]));
const num = (id) => parseFloat($(id).value);
const msg = (t) => { const el = $('toast'); el.textContent = t; el.style.display = t ? 'block' : 'none'; clearTimeout(msg.t); if (t) msg.t = setTimeout(() => (el.style.display = 'none'), 9000); };

function applyPreset() {
  const v = $('preset').value;
  document.body.classList.toggle('custom', v === 'custom');
  if (v !== 'custom') { $('lat').value = PRESETS[v].lat; $('lon').value = PRESETS[v].lon; }
}
function site() {
  const v = $('preset').value, lat = num('lat'), lon = num('lon');
  if (v !== 'custom') {
    const p = PRESETS[v];
    return { lat, lon, ghi: p.ghi, temps: monthlyTemps(lat, p.tAnnual, p.tAmp) };
  }
  return { lat, lon, ghi: ghiFromAnnual(lat, lon, num('ghiAnnual')), temps: monthlyTemps(lat, 15, 10) };
}

// ---------- sky ----------
const skyOpts = () => ({
  cx: num('cx') * state.img.w, cy: num('cy') * state.img.h, r: num('cr') * Math.min(state.img.w, state.img.h),
  heading: num('heading') || 0, threshold: num('thr'), projection: $('proj').value, mirror: $('mirror').value === '1',
});

function setImage(data, w, h, sky) {
  state.img = { data, w, h }; state.sky = sky;
  autoFit();
}
function autoFit() {
  if (!state.img) return;
  const c = detectCircle(state.img.data, state.img.w, state.img.h);
  $('cx').value = c.cx / state.img.w; $('cy').value = c.cy / state.img.h; $('cr').value = c.r / Math.min(state.img.w, state.img.h);
  refresh();
}
function loadFile(file) {
  const url = URL.createObjectURL(file), im = new Image();
  im.onload = () => {
    const s = Math.min(1, 800 / Math.max(im.width, im.height));
    const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, c.width, c.height);
    setImage(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, 'photo');
    URL.revokeObjectURL(url);
  };
  im.src = url;
}
$('file').onchange = (e) => e.target.files[0] && loadFile(e.target.files[0]);
$('demo').onclick = () => {
  const s = 360;
  const img = syntheticFisheye(s, [{ az0: 195, az1: 280, el: 38 }, { az0: 60, az1: 85, el: 22 }, { az0: 300, az1: 330, el: 15 }], { heading: 0 });
  $('heading').value = 0; $('mirror').value = '1'; $('proj').value = 'equidistant';
  setImage(img.data, img.w, img.h, 'demo');
};
$('open').onclick = () => { state.img = null; state.sky = 'none'; state.mask = openMask(); refresh(); };
$('auto').onclick = autoFit;
$('compass').onclick = async () => {
  try {
    if (window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission();
  } catch { /* ignore */ }
  const once = (e) => {
    const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? (360 - e.alpha) % 360 : null);
    if (h != null) { $('heading').value = Math.round(h); refresh(); }
    window.removeEventListener('deviceorientationabsolute', once, true); window.removeEventListener('deviceorientation', once, true);
  };
  window.addEventListener('deviceorientationabsolute', once, true); window.addEventListener('deviceorientation', once, true);
  const before = $('heading').value;
  setTimeout(() => { if ($('heading').value === before) msg('Compass not available here. Read the bearing from your phone compass app and type it into "Image-top heading".'); }, 2000);
};
$('device').onclick = async () => {
  const base = 'http://192.168.4.1';
  try {
    const meta = await (await fetch(base + '/meta.json')).json();
    if (meta.heading != null) $('heading').value = Math.round(meta.heading);
    const blob = await (await fetch(base + '/capture.jpg')).blob();
    loadFile(new File([blob], 'device.jpg'));
    if (meta.irradiance_wm2 != null) msg(`Device reference-cell irradiance: ${meta.irradiance_wm2.toFixed(0)} W/m²`);
  } catch (e) {
    msg('Could not reach the SunSite device at 192.168.4.1. Join its Wi-Fi first. Browsers (and the hosted page) block this kind of request: save the photo from the device and upload it instead, or run the app locally over http.');
  }
};

// ---------- drawing ----------
function drawPhoto() {
  const c = $('photo'), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  if (!state.img) { g.fillStyle = '#eef2f6'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#5b6b79'; g.font = '14px system-ui'; g.textAlign = 'center'; g.fillText('No photo – open sky assumed', c.width / 2, c.height / 2); return; }
  const { data, w, h } = state.img, o = skyOpts();
  const sc = Math.min(c.width / w, c.height / h), tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
  const tg = tmp.getContext('2d'), id = tg.createImageData(w, h); id.data.set(data); tg.putImageData(id, 0, 0);
  g.drawImage(tmp, 0, 0, w * sc, h * sc);
  // tint obstructed pixels for feedback
  const ov = g.getImageData(0, 0, c.width, c.height), d = ov.data;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const sx = Math.min(w - 1, (x / sc) | 0), sy = Math.min(h - 1, (y / sc) | 0), i = (y * c.width + x) * 4, j = (sy * w + sx) * 4;
    const lum = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
    const sky = (data[j + 2] > data[j] + 18 && data[j + 2] >= data[j + 1] - 8 && lum > 70) || lum > o.threshold;
    if (!sky && Math.hypot(sx - o.cx, sy - o.cy) < o.r) { d[i] = 0.5 * d[i] + 127; d[i + 1] *= 0.5; d[i + 2] *= 0.5; }
  }
  g.putImageData(ov, 0, 0);
  g.strokeStyle = '#e8890c'; g.lineWidth = 2; g.beginPath(); g.arc(o.cx * sc, o.cy * sc, o.r * sc, 0, 7); g.stroke();
}

function polar(g, R, cx, cy, az, el) { // az clockwise from N at top, centre = zenith; looking UP so E is on the left (same as the photo)
  const rr = ((90 - el) / 90) * R, a = (az * Math.PI) / 180;
  return [cx - rr * Math.sin(a), cy - rr * Math.cos(a)];
}
function drawPolar(lat, lon, panel) {
  const c = $('polar'), g = c.getContext('2d'), cx = c.width / 2, cy = c.height / 2, R = c.width / 2 - 22;
  g.clearRect(0, 0, c.width, c.height);
  // obstruction cells (sky chart: viewed from below with north up, east on the right => look-down convention)
  for (let a = 0; a < AZ_BINS; a++) for (let e = 0; e < EL_BINS; e++) {
    const f = state.mask.frac[a * EL_BINS + e]; if (f >= 0.98) continue;
    g.fillStyle = `rgba(60,70,60,${0.15 + 0.7 * (1 - f)})`;
    g.beginPath();
    const p1 = polar(g, R, cx, cy, a * 5, (e + 1) * 5), p2 = polar(g, R, cx, cy, (a + 1) * 5, (e + 1) * 5);
    const p3 = polar(g, R, cx, cy, (a + 1) * 5, e * 5), p4 = polar(g, R, cx, cy, a * 5, e * 5);
    g.moveTo(...p1); g.lineTo(...p2); g.lineTo(...p3); g.lineTo(...p4); g.closePath(); g.fill();
  }
  g.strokeStyle = '#c8d3dc'; g.fillStyle = '#5b6b79'; g.lineWidth = 1; g.font = '11px system-ui'; g.textAlign = 'center';
  [0, 30, 60].forEach((el) => { g.beginPath(); g.arc(cx, cy, ((90 - el) / 90) * R, 0, 7); g.stroke(); });
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, a]) => { const [x, y] = polar(g, R + 12, cx, cy, a, 0); g.fillText(t, x, y + 4); g.beginPath(); g.moveTo(cx, cy); g.lineTo(...polar(g, R, cx, cy, a, 0)); g.stroke(); });
  // sun paths: Jun, Mar/Sep, Dec
  [[5, '#e8890c'], [2, '#2b6cb0'], [11, '#6b46c1']].forEach(([m, col]) => {
    const { samples } = sampleDay(KLEIN_DOY[m], lat, lon, 10);
    g.strokeStyle = col; g.lineWidth = 2; g.beginPath();
    samples.forEach((s, i) => { const [x, y] = polar(g, R, cx, cy, s.az, s.el); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
    g.fillStyle = col;
    samples.forEach((s) => { if (Math.abs(s.h - Math.round(s.h)) < 0.09 && s.h > 0) { const [x, y] = polar(g, R, cx, cy, s.az, s.el); const t = maskTransmission(state.mask, s.az, s.el); g.globalAlpha = 0.4 + 0.6 * t; g.beginPath(); g.arc(x, y, t < 0.5 ? 2 : 3.5, 0, 7); g.fill(); g.globalAlpha = 1; } });
  });
  const [px, py] = polar(g, R, cx, cy, panel.az, 90 - panel.tilt);
  g.strokeStyle = '#1f9d55'; g.lineWidth = 2; g.beginPath(); g.arc(px, py, 6, 0, 7); g.stroke();
}

function bars(canvas, series, labels, colors) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, pad = { l: 40, r: 8, t: 10, b: 22 };
  g.clearRect(0, 0, W, H);
  const max = Math.max(...series.flat()) * 1.1 || 1, bw = (W - pad.l - pad.r) / 12;
  g.strokeStyle = '#e3e9ef'; g.fillStyle = '#5b6b79'; g.font = '11px system-ui'; g.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const y = pad.t + ((H - pad.t - pad.b) * i) / 4; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText(Math.round(max * (1 - i / 4)), pad.l - 4, y + 4); }
  g.textAlign = 'center';
  for (let m = 0; m < 12; m++) {
    series.forEach((s, k) => {
      const h = (s[m] / max) * (H - pad.t - pad.b), x = pad.l + m * bw + bw * (0.1 + 0.4 * k);
      g.fillStyle = colors[k]; g.fillRect(x, H - pad.b - h, bw * 0.4, h);
    });
    g.fillStyle = '#5b6b79'; g.fillText(labels[m], pad.l + m * bw + bw / 2, H - 6);
  }
}
function lines(canvas, series, colors, names) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height, pad = { l: 52, r: 8, t: 14, b: 22 };
  g.clearRect(0, 0, W, H);
  const all = series.flat(), lo = Math.min(...all, 0), hi = Math.max(...all, 1), n = series[0].length - 1;
  const X = (i) => pad.l + (i / n) * (W - pad.l - pad.r), Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  g.strokeStyle = '#e3e9ef'; g.fillStyle = '#5b6b79'; g.font = '11px system-ui'; g.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const v = lo + ((hi - lo) * i) / 4, y = Y(v); g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText('$' + Math.round(v / 100) / 10 + 'k', pad.l - 4, y + 4); }
  g.strokeStyle = '#16202a'; g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(W - pad.r, Y(0)); g.stroke();
  series.forEach((s, k) => { g.strokeStyle = colors[k]; g.lineWidth = 2; g.beginPath(); s.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); g.fillStyle = colors[k]; g.textAlign = 'left'; g.fillText(names[k], pad.l + 6 + k * 70, pad.t + 4); });
  g.fillStyle = '#5b6b79'; g.textAlign = 'center'; g.fillText('year', W / 2, H - 4);
}

// ---------- compute ----------
const $$ = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });
const money = (n) => (n < 0 ? '-$' : '$') + $$(Math.abs(n));

function refresh() {
  const s = site(), panel = { tilt: num('tilt'), az: num('azimuth') };
  if (state.img) state.mask = buildSkyMask(state.img.data, state.img.w, state.img.h, skyOpts());
  else state.mask = openMask();
  const measured = state.sky !== 'none';
  drawPhoto(); drawPolar(s.lat, s.lon, panel);

  const kWp = num('kwp');
  const common = { ...s, tilt: panel.tilt, azimuth: panel.az, kWp, sysEff: num('sysEff') };
  const shaded = monthlyEnergy({ ...common, mask: state.mask });
  const open = monthlyEnergy(common);
  const loss = 1 - shaded.annual / open.annual, svf = skyViewFactor(state.mask);
  $('skyStats').textContent = measured
    ? `Sky view factor ${(svf * 100).toFixed(0)}% · annual shading loss ${(loss * 100).toFixed(1)}%${state.sky === 'demo' ? ' (demo sky – not a real measurement)' : ''}`
    : 'No sky measurement: shading assumed zero and uncertainty widened.';

  const sigma = uncertainty(measured), p50kwh = shaded.annual, p90kwh = p50kwh * (1 - 1.2816 * sigma);
  const f = Object.fromEntries(FIN_IDS.map((id) => [id, num(id)]));
  Object.assign(f, { omInflation: DEFAULT_FIN.omInflation, invYear: DEFAULT_FIN.invYear, invCostPerW: DEFAULT_FIN.invCostPerW });
  const e50 = evaluate(kWp, p50kwh, f), e90 = evaluate(kWp, p90kwh, f);

  const flags = [];
  if (!measured) flags.push({ level: 'info', text: 'No on-site sky measurement: the P90 yield is more conservative. Take a sky photo to tighten the estimate.' });
  if (measured && loss > 0.25) flags.push({ level: 'block', text: `Shading loss is ${(loss * 100).toFixed(0)}%. Consider another roof section, tree work, or module-level power electronics before proceeding.` });
  if (f.selfCons < 0.4) flags.push({ level: 'info', text: 'Low self-consumption: value depends heavily on the export rate. Check net-metering / buyback rules.' });
  const best = bestOrientation({ ...common, mask: state.mask });
  const bestGain = best.annual / shaded.annual - 1;
  if (bestGain > 0.03) flags.push({ level: 'info', text: `With this sky, tilt ${best.tilt}° facing ${best.azimuth}° would yield ${(bestGain * 100).toFixed(1)}% more than your current orientation.` });
  flags.push({ level: 'info', text: 'Always confirm roof structure (age, rafters, wind/snow loads), main-panel capacity, utility interconnection and local permit/HOA rules before committing.' });

  const v = verdict(e50, e90, flags);
  const vEl = $('verdict'); vEl.className = 'verdict ' + v.label.replace('-', ''); vEl.innerHTML = `${v.label}<small>${v.reason}</small>`;
  const kpi = (b, l) => `<div class="kpi"><b>${b}</b><span>${l}</span></div>`;
  $('kpis').innerHTML = [
    kpi(`${$$(p50kwh)} kWh/yr`, `Year-1 energy (P50) · ±${(sigma * 100).toFixed(0)}%`),
    kpi(`${$$(p90kwh)} kWh/yr`, 'Conservative (P90)'),
    kpi(`${$$(p50kwh / kWp)} kWh/kW`, 'Specific yield'),
    kpi(`${(loss * 100).toFixed(1)}%`, 'Shading loss'),
    kpi(money(e50.capex), 'Net up-front cost'),
    kpi(e50.payback == null ? '> ' + f.years + ' yr' : e50.payback.toFixed(1) + ' yr', `Payback (P90: ${e90.payback == null ? '>' + f.years : e90.payback.toFixed(1)} yr)`),
    kpi(money(e50.npv), `NPV @ ${(f.discount * 100).toFixed(1)}%`),
    kpi(e50.irr == null ? 'n/a' : (e50.irr * 100).toFixed(1) + '%', 'IRR'),
    kpi('$' + e50.lcoe.toFixed(3) + '/kWh', 'Levelised cost of energy'),
    kpi(money(e50.netSavings), `${f.years}-yr net savings`),
  ].join('');
  $('flags').innerHTML = flags.map((x) => `<div class="flag ${x.level === 'block' ? '' : 'info'}">${x.text}</div>`).join('');
  bars($('monthly'), [open.monthly, shaded.monthly], MONTHS, ['#c8d3dc', '#e8890c']);
  lines($('cash'), [e50.cum, e90.cum], ['#1f9d55', '#c53030'], ['P50', 'P90']);
}

// ---------- wiring ----------
let t;
const schedule = () => { clearTimeout(t); t = setTimeout(refresh, 120); };
document.querySelectorAll('input:not([type=file]),select').forEach((el) => el.addEventListener('input', () => { if (el.id === 'preset') applyPreset(); schedule(); }));
$('print').onclick = () => { try { window.print(); } catch { /* blocked in sandbox */ } msg('If nothing opened, printing is blocked in this view: use your browser menu to print, or take a screenshot of the result.'); };
applyPreset();
$('demo').click();
