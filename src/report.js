// Builds the printable report as an HTML string. Every sentence is generated from the computed numbers by fixed
// templates; nothing here is a model's opinion. The Method section lists the equations behind the numbers.
import { KLEIN_DOY, sunAtSolarHour } from './solar.js';
import { maskTransmission } from './sky.js';
import { sizeForUse } from './analysis.js';
import { tornado } from './chart-sens.js';
import { monthlyBars, shadeCalendar, cashChart } from './charts.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (n, d = 0) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const money = (n) => `${n < 0 ? '-' : ''}$${fmt(Math.abs(n))}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compassName = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

/** Whole sunlit hours on a representative day that the measured horizon blocks (transmission < 50%). */
export function blockedHours(mask, lat, lon, doy) {
  const up = [], blocked = [];
  for (let h = 1; h <= 23; h++) {
    const s = sunAtSolarHour(doy, lat, lon, h);
    if (s.elevation <= 0) continue;
    up.push(h);
    if (maskTransmission(mask, s.azimuth, s.elevation) < 0.5) blocked.push(h);
  }
  return { up, blocked };
}

function summary(c) {
  const { r, kWp, panel, loc, state } = c, parts = [];
  const dir = `${compassName(panel.az)}-facing`, where = loc.label || `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`;
  parts.push(`A ${kWp.toFixed(1)} kW array tilted ${panel.tilt}° and ${dir} at ${esc(where)} is expected to produce about <b>${fmt(r.p50)} kWh</b> in its first year (${fmt(r.specificYield)} kWh per kW), and at least ${fmt(r.p90)} kWh in nine years out of ten.`);
  if (c.measured) parts.push(`The sky photo shows trees and buildings costing <b>${(r.loss * 100).toFixed(1)}%</b> of the energy an open sky would give.`);
  else parts.push('No sky photo was used, so shading is assumed to be zero and the conservative figure is wider.');
  parts.push(`That covers <b>${Math.round(r.coverage * 100)}%</b> of a ${fmt(c.money.annualUse)} kWh household.`);
  parts.push(r.e50.payback == null ? `At ${money(r.e50.capex)} net cost it does not pay back within ${c.money.years} years.` : `At ${money(r.e50.capex)} net cost it pays back in about <b>${r.e50.payback.toFixed(1)} years</b> (${r.e90.payback == null ? `not within ${c.money.years} years` : `${r.e90.payback.toFixed(1)} years`} at the conservative yield) and leaves ${money(r.e50.netSavings)} over ${c.money.years} years.`);
  void state;
  return parts.join(' ');
}

function row(a, b, note = '') { return `<tr><th scope="row">${a}</th><td>${b}</td><td class="note">${note}</td></tr>`; }

export function buildReport(c) {
  const { r, loc, state, site, panel, kWp, money: m, v, photoUrl, skySvg, sens, flags, date, touched } = c;
  const src = (id, stateVal) => (touched.has(id) ? 'your setting' : stateVal);
  const worst = r.open.monthly.map((o, i) => ({ i, loss: 1 - r.shaded.monthly[i] / o })).sort((a, b) => b.loss - a.loss)[0];
  const dec = blockedHours(r.mask, site.lat, site.lon, KLEIN_DOY[11]), jun = blockedHours(r.mask, site.lat, site.lon, KLEIN_DOY[5]);
  const needKw = sizeForUse(m.annualUse, r.specificYield, 1);
  const stateLine = `${esc(state.name)} average`;
  const html = [];

  html.push(`<header class="doc-head"><p class="eyebrow">Solar site report</p><h1>${esc(loc.label || `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`)}</h1>
    <p class="meta">${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)} · ${esc(state.name)} · ${esc(date)}</p></header>`);

  html.push(`<section><div class="doc-verdict" data-state="${{ GO: 'go', MAYBE: 'maybe', 'NO-GO': 'stop' }[v.label]}"><b>${v.label}</b><span>${esc(v.reason)}</span></div>
    <p class="lead">${summary(c)}</p></section>`);

  html.push(`<section><h2>1. What the sky does to the sun</h2>
    <div class="doc-two">${photoUrl ? `<figure><img src="${photoUrl}" alt="Sky photo with obstructions tinted"><figcaption>Photo, obstructions tinted red</figcaption></figure>` : ''}
    <figure>${skySvg}<figcaption>Sky chart: sun paths for Jun 21, Mar/Sep and Dec 21. Hollow dots are hours the sun is blocked.</figcaption></figure></div>
    <p>${c.measured ? `Sky view factor ${(r.svf * 100).toFixed(0)}%. On Dec 21 the sun is blocked for ${dec.blocked.length} of ${dec.up.length} daylight hours${dec.blocked.length ? ` (${dec.blocked.join(', ')} h solar time)` : ''}; on Jun 21 for ${jun.blocked.length} of ${jun.up.length}. The worst month is ${MONTHS[worst.i]} at ${(worst.loss * 100).toFixed(0)}% lost.` : 'No photo was provided.'}</p>
    <div class="doc-two"><figure>${shadeCalendar(r.mask, site.lat, site.lon)}<figcaption>Share of direct sun reaching the site, by month and solar hour</figcaption></figure>
    <figure>${monthlyBars(r.open.monthly, r.shaded.monthly)}<figcaption>Energy by month, kWh: open sky (pale) and measured sky</figcaption></figure></div>
    <table class="doc-table"><thead><tr><th>Month</th>${MONTHS.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>
    <tr><th scope="row">Open sky, kWh</th>${r.open.monthly.map((x) => `<td>${fmt(x)}</td>`).join('')}</tr>
    <tr><th scope="row">Measured, kWh</th>${r.shaded.monthly.map((x) => `<td>${fmt(x)}</td>`).join('')}</tr>
    <tr><th scope="row">Lost</th>${r.open.monthly.map((o, i) => `<td>${((1 - r.shaded.monthly[i] / o) * 100).toFixed(0)}%</td>`).join('')}</tr></tbody></table></section>`);

  const best = r.best;
  html.push(`<section><h2>2. Layout and size</h2><table class="doc-table"><thead><tr><th></th><th>Tilt</th><th>Direction</th><th>kWh per year</th></tr></thead><tbody>
    <tr><th scope="row">As entered</th><td>${panel.tilt}°</td><td>${compassName(panel.az)} ${panel.az}°</td><td>${fmt(r.p50)}</td></tr>
    <tr><th scope="row">Best for this sky</th><td>${best.tilt}°</td><td>${compassName(best.azimuth)} ${best.azimuth}°</td><td>${fmt(best.annual)} (${r.bestGain >= 0 ? '+' : ''}${(r.bestGain * 100).toFixed(1)}%)</td></tr></tbody></table>
    <p>To produce as much as the household uses (${fmt(m.annualUse)} kWh a year) at this layout takes about <b>${needKw.toFixed(1)} kW</b>, roughly ${money(needKw * 1000 * m.costPerW * (1 - m.incentivePct / 100))} installed. Roof area, structure and the utility's size limits can cap it lower.</p></section>`);

  html.push(`<section><h2>3. Economics</h2>
    <table class="doc-table kv"><tbody>
    ${row('Net up-front cost', money(r.e50.capex), `${kWp.toFixed(1)} kW × $${m.costPerW.toFixed(2)}/W${m.incentivePct ? ` less ${m.incentivePct}% incentives` : ''}`)}
    ${row('Year-one energy, expected / conservative', `${fmt(r.p50)} / ${fmt(r.p90)} kWh`, `uncertainty ±${(r.sigma * 100).toFixed(1)}% (1σ)`)}
    ${row('Payback, expected / conservative', `${r.e50.payback == null ? `over ${m.years}` : r.e50.payback.toFixed(1)} / ${r.e90.payback == null ? `over ${m.years}` : r.e90.payback.toFixed(1)} years`)}
    ${row(`Net present value at ${(m.discount * 100).toFixed(1)}%`, `${money(r.e50.npv)} / ${money(r.e90.npv)}`, 'expected / conservative')}
    ${row('Internal rate of return', r.e50.irr == null ? 'n/a' : `${(r.e50.irr * 100).toFixed(1)}%`)}
    ${row('Cost of the energy over its life', `$${r.e50.lcoe.toFixed(3)}/kWh`, `against $${(m.priceCents / 100).toFixed(3)} retail`)}
    ${row(`${m.years}-year net savings`, money(r.e50.netSavings))}
    </tbody></table>
    <figure>${cashChart(r.e50.cum, r.e90.cum, r.e50.payback, r.e90.payback)}<figcaption>Cumulative cash, dollars by year. Solid is expected, dashed is conservative; dots mark payback.</figcaption></figure>
    <h3>What moves the answer</h3>
    <figure>${tornado(sens, r.e50.npv)}<figcaption>Change in net present value when one input moves and the rest stay put</figcaption></figure></section>`);

  html.push(`<section><h2>4. Method</h2><ol class="method">
    <li><b>Sun position.</b> Declination and hour angle from the date and time give the sun's elevation and azimuth for a representative day of each month (low-precision astronomical algorithm).</li>
    <li><b>Shading.</b> Each fisheye pixel maps to a sky direction (${c.lens}). Pixels are classified as sky or obstruction with an Otsu threshold on the blue channel, then binned into 5° × 5° cells. The direct sun is multiplied by the clear share of the cell it passes through.</li>
    <li><b>Sunshine.</b> Monthly mean horizontal irradiation (${esc(site.source)}) is converted to a clearness index, <i>k<sub>t</sub> = H / H<sub>0</sub></i>. The diffuse share is <i>1 − 1.13 k<sub>t</sub></i> (Page); direct normal irradiance is <i>(G − D) / sin(elevation)</i>.</li>
    <li><b>Panel plane.</b> <i>POA = DNI·cos(AOI)·IAM·shade + D·(1 + cos β)/2·SVF + 0.2·G·(1 − cos β)/2</i>, with β the tilt and SVF the cosine-weighted sky view of the panel.</li>
    <li><b>Power.</b> <i>P = kW · POA/1000 · (1 − 0.0035 (T<sub>cell</sub> − 25)) · ${m.sysEff ?? 0.84}</i>, with <i>T<sub>cell</sub> = T<sub>air</sub> + POA (45 − 20)/800</i>, summed over each month's days.</li>
    <li><b>Range.</b> Expected (P50) is the computed value; conservative (P90) is P50 × (1 − 1.2816σ), with σ the root-sum-square of weather 5%, model 3% and shading ${c.measured ? '3% (measured)' : '10% (not measured)'}.</li>
    <li><b>Money.</b> Each year's value is energy × (self-used share × price + exported share × export credit), with price rising ${(m.escal * 100).toFixed(1)}% a year, ${(m.degr * 100).toFixed(1)}% a year module degradation, O&amp;M and an inverter replacement in year 12. NPV discounts every year at ${(m.discount * 100).toFixed(1)}%.</li></ol></section>`);

  html.push(`<section><h2>5. Inputs and where they came from</h2><table class="doc-table kv"><tbody>
    ${row('Location', esc(loc.label || 'coordinates'), esc(loc.source))}
    ${row('Sunshine data', `${site.annualGhi.toFixed(2)} kWh/m²/day average`, esc(site.source))}
    ${row('Electricity price', `${m.priceCents.toFixed(1)}¢/kWh`, src('priceCents', stateLine))}
    ${row('Installed cost', `$${m.costPerW.toFixed(2)}/W`, src('costPerW', stateLine))}
    ${row('Export credit', `${m.exportPct}% of retail`, src('exportPct', `${stateLine} policy tier`))}
    ${row('Household use', `${fmt(m.annualUse)} kWh/year`, src('annualUse', stateLine))}
    ${row('Used at home', `${Math.round(m.usedAtHome * 100)}%`, src('usedAtHome', 'default'))}
    ${row('Incentives', `${m.incentivePct}%`, src('incentivePct', 'default (none assumed)'))}
    ${row('Sky', c.measured ? 'measured from photo' : 'not measured', esc(c.sourceLabel))}
    </tbody></table>
    <p class="note">State values are starting points. Replace them with the customer's bill, the installer's quote and the utility's export terms before relying on the money figures.</p></section>`);

  html.push(`<section><h2>6. Before you build</h2><ul class="checklist">
    <li>Confirm the roof's age, rafters and load capacity with the installer or a structural engineer.</li>
    <li>Check the main electrical panel and service size against the system.</li>
    <li>Ask the utility about interconnection, export credit and any size limit.</li>
    <li>Check local permits, fire setbacks and any HOA rules.</li>
    <li>Get at least three quotes and compare them with the cost used here.</li>
    <li>Check current federal, state and utility incentives.</li>
    ${flags.filter((f) => f.level === 'block').map((f) => `<li><b>${esc(f.text)}</b></li>`).join('')}
    </ul></section>`);
  return html.join('\n');
}
