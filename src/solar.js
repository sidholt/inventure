// Solar geometry (NOAA-style low-precision algorithm, ~0.05 deg) and sampling helpers.
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const mod = (a, n) => ((a % n) + n) % n;

// Representative day of year for each month (Klein) and days per month.
export const KLEIN_DOY = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];
export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Sun position. azimuth is degrees clockwise from north. */
export function solarPosition(ms, lat, lon) {
  const jd = ms / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = mod(280.46 + 0.9856474 * n, 360);
  const g = mod(357.528 + 0.9856003 * n, 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 4e-7 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = mod(280.46061837 + 360.98564736629 * n, 360);
  const H = (gmst + lon) * D2R - ra; // hour angle, west positive
  const phi = lat * D2R;
  const sinEl = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl))) * R2D;
  const az = mod(Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) * R2D + 180, 360);
  return { elevation: el, azimuth: az };
}

export const extraterrestrialNormal = (doy) => 1361 * (1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365));

const sampleCache = new Map();
/** Sun samples for a day at 15-min steps (mean solar time). Only el>0 kept. */
export function sampleDay(doy, lat, lon, stepMin = 15) {
  const key = `${doy}|${lat}|${lon}|${stepMin}`;
  if (sampleCache.has(key)) return sampleCache.get(key);
  const start = Date.UTC(2025, 0, 1) + (doy - 1) * 86400000;
  const i0 = extraterrestrialNormal(doy);
  const out = [];
  for (let m = stepMin / 2; m < 1440; m += stepMin) {
    const h = m / 60;
    const ms = start + (h - lon / 15) * 3600000;
    const p = solarPosition(ms, lat, lon);
    if (p.elevation > 0) out.push({ h, el: p.elevation, az: p.azimuth, g0: i0 * Math.sin(p.elevation * D2R) });
  }
  const res = { samples: out, dt: stepMin / 60 };
  sampleCache.set(key, res);
  return res;
}

/** Sun position at an exact mean-solar hour (0-24) of a representative day. */
export function sunAtSolarHour(doy, lat, lon, hour) {
  const start = Date.UTC(2025, 0, 1) + (doy - 1) * 86400000;
  return solarPosition(start + (hour - lon / 15) * 3600000, lat, lon);
}

/** Daily extraterrestrial horizontal irradiation (kWh/m2/day) per month. */
export function monthlyH0(lat, lon) {
  return KLEIN_DOY.map((doy) => {
    const { samples, dt } = sampleDay(doy, lat, lon);
    return samples.reduce((a, s) => a + s.g0 * dt, 0) / 1000;
  });
}
