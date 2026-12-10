// SVG chart builders. Each returns an SVG string (plus hit points where useful); colours come from CSS variables
// so light/dark themes and print all work. No dependencies.
import { KLEIN_DOY, sampleDay, sunAtSolarHour } from './solar.js';
import { AZ_BINS, EL_BINS, maskTransmission, horizonProfile } from './sky.js';

const f1 = (n) => (Math.round(n * 10) / 10).toString();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nice" tick values covering [lo, hi]. */
export function niceTicks(lo, hi, count = 5) {
  const span = hi - lo || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
  return out;
}
const compact = (v) => (Math.abs(v) >= 1000 ? `${f1(v / 1000)}k` : `${Math.round(v)}`);

// ---------------------------------------------------------------- sky chart
/**
 * Polar sky chart looking UP: zenith at centre, north at top, east on the LEFT (matches the photo).
 * Shows obstruction cells, horizon profile, sun paths with hour markers (hollow = blocked), and the panel's pointing.
 */
export function skyChart({ mask, lat, lon, panel }) {
  const S = 420, cx = S / 2, cy = S / 2, R = 168;
  const rad = (el) => ((90 - el) / 90) * R;
  const pt = (az, el) => { const a = (az * Math.PI) / 180, r = rad(el); return [cx - r * Math.sin(a), cy - r * Math.cos(a)]; };
  const xy = (p) => `${f1(p[0])} ${f1(p[1])}`;
  let g = '';

  // dome background + elevation rings
  g += `<circle class="sc-dome" cx="${cx}" cy="${cy}" r="${R}"/>`;
  for (const el of [60, 30]) g += `<circle class="sc-ring" cx="${cx}" cy="${cy}" r="${f1(rad(el))}"/>`;
  for (const el of [60, 30]) g += `<text class="sc-tick" x="${cx + 3}" y="${cy - rad(el) - 3}">${el}°</text>`;

  // obstruction cells
  let cells = '';
  for (let a = 0; a < AZ_BINS; a++) {
    for (let e = 0; e < EL_BINS; e++) {
      const f = mask.frac[a * EL_BINS + e];
      if (f > 0.97) continue;
      const rO = rad(e * 5), rI = rad((e + 1) * 5);
      const p1 = pt(a * 5, e * 5), p2 = pt((a + 1) * 5, e * 5), p3 = pt((a + 1) * 5, (e + 1) * 5), p4 = pt(a * 5, (e + 1) * 5);
      cells += `<path d="M${xy(p1)}A${f1(rO)} ${f1(rO)} 0 0 0 ${xy(p2)}L${xy(p3)}A${f1(rI)} ${f1(rI)} 0 0 1 ${xy(p4)}Z" fill-opacity="${f1(0.92 * (1 - f))}" stroke-opacity="${f1(0.92 * (1 - f))}"/>`;
    }
  }
  g += `<g class="sc-obst">${cells}</g>`;

  // compass spokes + labels
  for (let az = 0; az < 360; az += 30) {
    const [x1, y1] = pt(az, 0), major = az % 90 === 0;
    g += `<line class="${major ? 'sc-spoke major' : 'sc-spoke'}" x1="${cx}" y1="${cy}" x2="${f1(x1)}" y2="${f1(y1)}"/>`;
    const [lx, ly] = (() => { const a = (az * Math.PI) / 180, r = R + (major ? 17 : 13); return [cx - r * Math.sin(a), cy - r * Math.cos(a)]; })();
    const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[az] ?? az;
    g += `<text class="${major ? 'sc-compass' : 'sc-deg'}" x="${f1(lx)}" y="${f1(ly + 3.5)}">${label}</text>`;
  }

  // horizon profile
  const hp = horizonProfile(mask, 0.5);
  let d = '';
  for (let a = 0; a <= AZ_BINS; a++) { const p = pt(((a % AZ_BINS) + 0.5) * 5, hp[a % AZ_BINS]); d += (a ? 'L' : 'M') + xy(p); }
  g += `<path class="sc-horizon" d="${d}Z"/>`;

  // sun paths
  const paths = [[5, 'jun', 'Jun 21'], [2, 'eq', 'Mar / Sep'], [11, 'dec', 'Dec 21']];
  const points = [];
  for (const [m, cls, name] of paths) {
    const { samples } = sampleDay(KLEIN_DOY[m], lat, lon, 10);
    if (!samples.length) continue;
    g += `<path class="sc-sun ${cls}" d="${samples.map((s, i) => (i ? 'L' : 'M') + xy(pt(s.az, s.el))).join('')}"/>`;
    for (let hour = 1; hour <= 23; hour++) { // one marker per exact solar hour
      const s = sunAtSolarHour(KLEIN_DOY[m], lat, lon, hour);
      if (s.elevation <= 0) continue;
      const [x, y] = pt(s.azimuth, s.elevation), t = maskTransmission(mask, s.azimuth, s.elevation), blocked = t < 0.5;
      g += `<circle class="sc-hour ${cls}${blocked ? ' blocked' : ''}" cx="${f1(x)}" cy="${f1(y)}" r="${blocked ? 3.2 : 3.6}"/>`;
      if (cls === 'eq' && hour % 2 === 0 && hour >= 8 && hour <= 16) {
        const ox = x - cx, oy = y - cy, len = Math.hypot(ox, oy) || 1; // push the label away from the zenith, clear of the path
        g += `<text class="sc-hr" x="${f1(x + (ox / len) * 12)}" y="${f1(y + (oy / len) * 12 + 3.5)}" text-anchor="middle">${hour}</text>`;
      }
      points.push({ x, y, text: `${name}, ${String(hour).padStart(2, '0')}:00 solar time · elevation ${s.elevation.toFixed(0)}° · azimuth ${s.azimuth.toFixed(0)}° · ${blocked ? 'blocked' : t < 0.95 ? `${Math.round(t * 100)}% clear` : 'clear'}` });
    }
    const last = samples[samples.length - 1], [lx, ly] = pt(last.az, last.el);
    g += `<text class="sc-sunlabel ${cls}" x="${f1(lx - 6)}" y="${f1(ly + 14)}" text-anchor="end">${name}</text>`;
  }

  // panel pointing
  const [px, py] = pt(panel.az, Math.max(0, 90 - panel.tilt));
  g += `<g class="sc-panel"><circle cx="${f1(px)}" cy="${f1(py)}" r="7"/><path d="M${f1(px - 11)} ${f1(py)}H${f1(px + 11)}M${f1(px)} ${f1(py - 11)}V${f1(py + 11)}"/></g>`;
  points.push({ x: px, y: py, text: `Panel normal · tilt ${panel.tilt}° · azimuth ${panel.az}°` });

  return { svg: `<svg class="chart sky-chart" viewBox="0 0 ${S} ${S}" role="img" aria-label="Sky chart: obstructions, horizon and sun paths">${g}</svg>`, points, size: S };
}

// ---------------------------------------------------------------- monthly energy
export function monthlyBars(open, shaded) {
  const W = 480, H = 230, m = { l: 40, r: 8, t: 12, b: 24 };
  const max = Math.max(...open) * 1.08, ticks = niceTicks(0, max, 4), top = ticks[ticks.length - 1];
  const x = (i) => m.l + ((W - m.l - m.r) / 12) * i, bw = ((W - m.l - m.r) / 12) * 0.62;
  const y = (v) => m.t + (1 - v / top) * (H - m.t - m.b);
  let g = '';
  for (const t of ticks) g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${f1(y(t))}" y2="${f1(y(t))}"/><text class="axis" x="${m.l - 6}" y="${f1(y(t) + 3.5)}" text-anchor="end">${compact(t)}</text>`;
  const peak = shaded.indexOf(Math.max(...shaded));
  for (let i = 0; i < 12; i++) {
    const bx = x(i) + ((W - m.l - m.r) / 12 - bw) / 2;
    g += `<rect class="bar-open" x="${f1(bx)}" y="${f1(y(open[i]))}" width="${f1(bw)}" height="${f1(y(0) - y(open[i]))}"><title>${MONTHS[i]}: ${Math.round(open[i])} kWh with open sky</title></rect>`;
    g += `<rect class="bar-meas" x="${f1(bx)}" y="${f1(y(shaded[i]))}" width="${f1(bw)}" height="${f1(y(0) - y(shaded[i]))}"><title>${MONTHS[i]}: ${Math.round(shaded[i])} kWh measured sky (${open[i] > 0 ? Math.round((1 - shaded[i] / open[i]) * 100) : 0}% lost)</title></rect>`;
    g += `<text class="axis" x="${f1(bx + bw / 2)}" y="${H - 8}" text-anchor="middle">${MONTHS[i][0]}</text>`;
  }
  g += `<text class="datalabel" x="${f1(x(peak) + ((W - m.l - m.r) / 12) / 2)}" y="${f1(y(shaded[peak]) - 5)}" text-anchor="middle">${Math.round(shaded[peak])}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly energy in kWh, open sky versus measured sky">${g}</svg>`;
}

// ---------------------------------------------------------------- shade calendar
/** Month x hour grid of direct-sun availability through the measured horizon. */
export function shadeCalendar(mask, lat, lon) {
  const hours = [], W = 480, m = { l: 34, r: 8, t: 18, b: 6 }, rowH = 15;
  const grid = [];
  for (let mo = 0; mo < 12; mo++) {
    const { samples } = sampleDay(KLEIN_DOY[mo], lat, lon, 15);
    const row = {};
    for (const s of samples) { const h = Math.floor(s.h); (row[h] ||= []).push(maskTransmission(mask, s.az, s.el)); }
    grid.push(row);
    for (const h of Object.keys(row)) if (!hours.includes(+h)) hours.push(+h);
  }
  hours.sort((a, b) => a - b);
  const h0 = hours[0], h1 = hours[hours.length - 1], n = h1 - h0 + 1, cw = (W - m.l - m.r) / n, H = m.t + rowH * 12 + m.b;
  let g = '';
  for (let h = h0; h <= h1; h++) if ((h - h0) % 2 === 0) g += `<text class="axis" x="${f1(m.l + (h - h0) * cw + cw / 2)}" y="11" text-anchor="middle">${h}</text>`;
  for (let mo = 0; mo < 12; mo++) {
    g += `<text class="axis" x="${m.l - 6}" y="${m.t + mo * rowH + rowH / 2 + 3.5}" text-anchor="end">${MONTHS[mo]}</text>`;
    for (let h = h0; h <= h1; h++) {
      const v = grid[mo][h];
      if (!v) continue;
      const t = v.reduce((a, b) => a + b, 0) / v.length;
      g += `<rect class="${t < 0.25 ? 'cal-blocked' : 'cal-sun'}" x="${f1(m.l + (h - h0) * cw + 0.5)}" y="${m.t + mo * rowH + 0.5}" width="${f1(cw - 1)}" height="${rowH - 1}" ${t < 0.25 ? '' : `fill-opacity="${f1(0.18 + 0.82 * t)}"`}><title>${MONTHS[mo]} ${h}:00 solar time: ${Math.round(t * 100)}% of direct sun reaches the site</title></rect>`;
    }
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Direct sun available by month and hour of day">${g}</svg>`;
}

// ---------------------------------------------------------------- cash flow
export function cashChart(cum50, cum90, pay50, pay90) {
  const W = 480, H = 230, m = { l: 46, r: 40, t: 14, b: 26 };
  const all = [...cum50, ...cum90], lo = Math.min(...all, 0), hi = Math.max(...all, 1);
  const ticks = niceTicks(lo, hi, 4), yl = ticks[0] < lo ? ticks[0] : lo, yh = ticks[ticks.length - 1] > hi ? ticks[ticks.length - 1] : hi;
  const n = cum50.length - 1;
  const X = (i) => m.l + (i / n) * (W - m.l - m.r), Y = (v) => m.t + (1 - (v - yl) / (yh - yl)) * (H - m.t - m.b);
  let g = '';
  for (const t of ticks) g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${f1(Y(t))}" y2="${f1(Y(t))}"/><text class="axis" x="${m.l - 6}" y="${f1(Y(t) + 3.5)}" text-anchor="end">${t < 0 ? '-' : ''}$${compact(Math.abs(t))}</text>`;
  g += `<line class="zero" x1="${m.l}" x2="${W - m.r}" y1="${f1(Y(0))}" y2="${f1(Y(0))}"/>`;
  for (let yr = 0; yr <= n; yr += 5) g += `<text class="axis" x="${f1(X(yr))}" y="${H - 8}" text-anchor="middle">${yr}</text>`;
  const line = (a) => a.map((v, i) => (i ? 'L' : 'M') + `${f1(X(i))} ${f1(Y(v))}`).join('');
  g += `<path class="line p90" d="${line(cum90)}"/><path class="line p50" d="${line(cum50)}"/>`;
  const mark = (pay, cls) => (pay == null ? '' : `<circle class="pay ${cls}" cx="${f1(X(pay))}" cy="${f1(Y(0))}" r="4"/>`);
  g += mark(pay90, 'p90') + mark(pay50, 'p50');
  g += `<text class="endlabel p50" x="${W - m.r + 4}" y="${f1(Y(cum50[n]) + 3.5)}">P50</text><text class="endlabel p90" x="${W - m.r + 4}" y="${f1(Y(cum90[n]) + 3.5)}">P90</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative cash flow by year at expected and conservative yield">${g}</svg>`;
}

// ---------------------------------------------------------------- yield range bar
export function rangeBar(open, p50, p90) {
  const W = 480, H = 54, sc = (v) => (v / open) * W, x50 = sc(p50), x90 = sc(p90);
  const crowded = x50 - x90 < 74; // keep the two top labels from colliding
  return `<svg class="chart range" viewBox="0 0 ${W} ${H}" role="img" aria-label="Expected yield compared with open-sky yield">
    <rect class="rb-open" x="0" y="18" width="${W}" height="14"/>
    <rect class="rb-meas" x="0" y="18" width="${f1(x50)}" height="14"/>
    <line class="rb-p90" x1="${f1(x90)}" x2="${f1(x90)}" y1="12" y2="38"/>
    <text class="axis" x="${f1(x90 - 4)}" y="10" text-anchor="end">P90 ${Math.round(p90).toLocaleString()}</text>
    <text class="axis" x="${f1(crowded ? (x50 + 100 > W ? W : x50 + 4) : x50)}" y="10" text-anchor="${crowded && x50 + 100 <= W ? 'start' : 'end'}">P50 ${Math.round(p50).toLocaleString()}</text>
    <text class="axis" x="0" y="50">0</text>
    <text class="axis" x="${W}" y="50" text-anchor="end">open sky ${Math.round(open).toLocaleString()} kWh</text></svg>`;
}
