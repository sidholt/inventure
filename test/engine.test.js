import test from 'node:test';
import assert from 'node:assert/strict';
import { solarPosition, monthlyH0 } from '../src/solar.js';
import { syntheticFisheye, buildSkyMask, maskTransmission, detectCircle, openMask, skyViewFactor } from '../src/sky.js';
import { monthlyEnergy, monthlyTemps, PRESETS, bestOrientation, ghiFromAnnual } from '../src/yield.js';
import { evaluate, verdict, DEFAULT_FIN } from '../src/finance.js';

const A = PRESETS.atlanta;
const base = { lat: A.lat, lon: A.lon, ghi: A.ghi, temps: monthlyTemps(A.lat, A.tAnnual, A.tAmp), kWp: 1, tilt: 30, azimuth: 180 };

test('solar noon elevation at summer solstice matches 90-lat+23.44', () => {
  let max = -90;
  for (let m = 0; m < 1440; m += 5) {
    const p = solarPosition(Date.UTC(2025, 5, 21, 0, m) + 0 , A.lat, A.lon);
    max = Math.max(max, p.elevation);
  }
  assert.ok(Math.abs(max - (90 - A.lat + 23.44)) < 0.5, `max elevation ${max}`);
});

test('sun is south at solar noon, east in the morning', () => {
  const noon = Date.UTC(2025, 2, 20, 12) + (-A.lon / 15 - 12) * 3600000 + 12 * 3600000 - 12 * 3600000;
  const p = solarPosition(Date.UTC(2025, 2, 20, 17, 30), A.lat, A.lon); // ~12:30 local solar
  assert.ok(Math.abs(p.azimuth - 180) < 15, `az ${p.azimuth}`);
  const am = solarPosition(Date.UTC(2025, 2, 20, 13, 0), A.lat, A.lon);
  assert.ok(am.azimuth < 120 && am.elevation > 0);
  void noon;
});

test('daily extraterrestrial irradiation is sane (Atlanta Jun ~ 11, Dec ~ 4.5 kWh/m2/day)', () => {
  const h0 = monthlyH0(A.lat, A.lon);
  assert.ok(h0[5] > 10.5 && h0[5] < 11.8, `jun ${h0[5]}`);
  assert.ok(h0[11] > 4 && h0[11] < 5.2, `dec ${h0[11]}`);
});

test('unshaded 30deg south array in Atlanta is in the PVWatts-like range (1250-1550 kWh/kWp)', () => {
  const r = monthlyEnergy(base);
  assert.ok(r.annual > 1250 && r.annual < 1550, `annual ${r.annual}`);
});

test('south beats north; flat is between', () => {
  const s = monthlyEnergy(base).annual, n = monthlyEnergy({ ...base, azimuth: 0 }).annual, f = monthlyEnergy({ ...base, tilt: 0 }).annual;
  assert.ok(s > f && f > n, `${s} ${f} ${n}`);
});

test('best orientation (no shading) is roughly south-facing, 15-35deg tilt', () => {
  const b = bestOrientation(base);
  assert.ok(b.azimuth >= 165 && b.azimuth <= 195, JSON.stringify(b));
  assert.ok(b.tilt >= 15 && b.tilt <= 35, JSON.stringify(b));
});

test('fisheye orientation: obstruction in the east shows on image-left and in the east of the mask', () => {
  const img = syntheticFisheye(400, [{ az0: 60, az1: 120, el: 40 }], { heading: 0 });
  const px = (x, y) => img.data[(y * 400 + x) * 4 + 1];
  assert.ok(px(200 - 120, 200) < 80, 'left of centre should be dark (east obstruction)');
  assert.ok(px(200 + 120, 200) > 120, 'right of centre should be sky');
  const mask = buildSkyMask(img.data, 400, 400, { cx: 200, cy: 200, r: 200, heading: 0 });
  assert.ok(maskTransmission(mask, 90, 20) < 0.1);
  assert.ok(maskTransmission(mask, 270, 20) > 0.9);
  assert.ok(maskTransmission(mask, 90, 60) > 0.9, 'above the obstacle is clear');
});

test('heading rotates the mask', () => {
  const img = syntheticFisheye(300, [{ az0: 150, az1: 210, el: 35 }], { heading: 90 });
  const mask = buildSkyMask(img.data, 300, 300, { heading: 90 });
  assert.ok(maskTransmission(mask, 180, 15) < 0.1);
  assert.ok(maskTransmission(mask, 0, 15) > 0.9);
});

test('detectCircle finds a fisheye disc on a black background', () => {
  const w = 600, h = 400, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, inside = Math.hypot(x - 330, y - 200) < 190;
    data[i] = inside ? 120 : 0; data[i + 1] = inside ? 170 : 0; data[i + 2] = inside ? 230 : 0; data[i + 3] = 255;
  }
  const c = detectCircle(data, w, h);
  assert.ok(Math.abs(c.cx - 330) < 4 && Math.abs(c.cy - 200) < 4 && Math.abs(c.r - 190) < 5, JSON.stringify(c));
});

test('southern obstruction costs more than a northern one of equal size', () => {
  const mk = (az0, az1) => buildSkyMask(syntheticFisheye(300, [{ az0, az1, el: 35 }]).data, 300, 300, {});
  const open = monthlyEnergy(base).annual;
  const south = monthlyEnergy({ ...base, mask: mk(150, 210) }).annual;
  const north = monthlyEnergy({ ...base, mask: mk(330, 30) }).annual;
  assert.ok(south < open * 0.95, `south loss ${(1 - south / open) * 100}%`);
  assert.ok(north > open * 0.97, `north loss ${(1 - north / open) * 100}%`);
  assert.ok((open - south) > 4 * (open - north), 'a southern obstruction should cost several times more');
});

test('open mask equals no mask; svf of open sky is 1', () => {
  assert.equal(monthlyEnergy({ ...base, mask: openMask() }).annual, monthlyEnergy(base).annual);
  assert.ok(Math.abs(skyViewFactor(openMask()) - 1) < 1e-9);
});

test('custom annual GHI reproduces that annual mean', () => {
  const m = ghiFromAnnual(40, -100, 4.5);
  assert.equal(m.length, 12);
  const mean = m.reduce((a, v, i) => a + v * [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][i], 0) / 365;
  assert.ok(Math.abs(mean - 4.5) < 0.01);
});

test('finance: verdict logic and sane metrics', () => {
  const kwh = 7000, kWp = 5;
  const p50 = evaluate(kWp, kwh), p90 = evaluate(kWp, kwh * 0.9);
  assert.ok(p50.payback > 5 && p50.payback < 25, `payback ${p50.payback}`);
  assert.ok(p50.lcoe > 0.04 && p50.lcoe < 0.2, `lcoe ${p50.lcoe}`);
  assert.ok(p50.npv > p90.npv);
  const rich = evaluate(kWp, kwh, { ...DEFAULT_FIN, rate: 0.4 });
  assert.equal(verdict(rich, rich).label, 'GO');
  const poor = evaluate(kWp, kwh * 0.4, { ...DEFAULT_FIN, rate: 0.08, costPerW: 4 });
  assert.equal(verdict(poor, poor).label, 'NO-GO');
});

test('sunAtSolarHour: exactly one position per hour, rises through noon and is due south at noon', async () => {
  const { sunAtSolarHour } = await import('../src/solar.js');
  const noon = sunAtSolarHour(172, A.lat, A.lon, 12);
  assert.ok(Math.abs(noon.azimuth - 180) < 4, `noon az ${noon.azimuth}`);
  assert.ok(Math.abs(noon.elevation - (90 - A.lat + 23.44)) < 1, `noon el ${noon.elevation}`);
  assert.ok(sunAtSolarHour(172, A.lat, A.lon, 9).elevation < noon.elevation);
  assert.ok(sunAtSolarHour(172, A.lat, A.lon, 9).azimuth < 180 && sunAtSolarHour(172, A.lat, A.lon, 15).azimuth > 180);
});
