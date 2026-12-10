// Energy yield: monthly-mean irradiation -> hourly-ish POA with measured shading -> kWh.
import { KLEIN_DOY, DAYS_IN_MONTH, sampleDay, monthlyH0 } from './solar.js';
import { maskTransmission, diffuseFactor, openMask } from './sky.js';

const D2R = Math.PI / 180;

/** Presets: monthly mean daily GHI (kWh/m2/day). APPROXIMATE typical values; replace with NSRDB/PVWatts. */
export const PRESETS = {
  atlanta: { name: 'Atlanta, GA', lat: 33.75, lon: -84.39, tAnnual: 17, tAmp: 10,
    ghi: [2.4, 3.2, 4.3, 5.4, 6.0, 6.3, 6.0, 5.6, 4.7, 3.9, 2.8, 2.2] },
  savannah: { name: 'Savannah, GA', lat: 32.08, lon: -81.09, tAnnual: 19.5, tAmp: 9,
    ghi: [2.9, 3.8, 4.8, 5.9, 6.2, 6.0, 5.9, 5.4, 4.7, 4.0, 3.1, 2.6] },
};

/** Monthly GHI from a single annual mean, assuming constant clearness. For locations without a preset. */
export function ghiFromAnnual(lat, lon, annual) {
  const h0 = monthlyH0(lat, lon);
  const mean = h0.reduce((a, v, i) => a + v * DAYS_IN_MONTH[i], 0) / 365;
  return h0.map((v) => (v * annual) / mean);
}

export function monthlyTemps(lat, tAnnual, tAmp) {
  const s = lat < 0 ? -1 : 1;
  return KLEIN_DOY.map((d) => tAnnual + s * tAmp * Math.cos((2 * Math.PI * (d - 200)) / 365));
}

/**
 * p: {lat, lon, ghi[12], temps[12], tilt, azimuth (180=south), kWp, sysEff, mask, albedo, gamma, noct}
 * returns {monthly[12] kWh, annual kWh, poa[12] kWh/m2/day, beamShare}
 */
export function monthlyEnergy(p) {
  const { lat, lon, ghi, temps, tilt, azimuth, kWp } = p;
  const sysEff = p.sysEff ?? 0.84, albedo = p.albedo ?? 0.2, gamma = p.gamma ?? -0.0035, noct = p.noct ?? 45;
  const mask = p.mask ?? openMask();
  const h0 = monthlyH0(lat, lon);
  const T = tilt * D2R, sinT = Math.sin(T), cosT = Math.cos(T);
  const dfac = diffuseFactor(mask, tilt, azimuth);
  const monthly = [], poaDay = [];
  for (let m = 0; m < 12; m++) {
    const kt = Math.min(0.82, ghi[m] / h0[m]);
    const fd = Math.max(0.15, Math.min(1, 1 - 1.13 * kt)); // Page monthly diffuse fraction
    const { samples, dt } = sampleDay(KLEIN_DOY[m], lat, lon);
    let e = 0, poaSum = 0;
    for (const s of samples) {
      const sinEl = Math.sin(s.el * D2R), cosEl = Math.cos(s.el * D2R);
      const G = kt * s.g0;
      let D = fd * G, Bn = 0;
      if (s.el >= 3) Bn = Math.min((G - D) / sinEl, 1000); else D = G;
      const cosAoi = sinEl * cosT + cosEl * sinT * Math.cos((s.az - azimuth) * D2R);
      let beam = 0;
      if (cosAoi > 0.02) {
        const iam = Math.max(0, 1 - 0.05 * (1 / cosAoi - 1));
        beam = Bn * cosAoi * iam * maskTransmission(mask, s.az, s.el);
      }
      const poa = beam + D * ((1 + cosT) / 2) * dfac + G * albedo * ((1 - cosT) / 2);
      const tamb = temps[m] + 5 * Math.cos((2 * Math.PI * (s.h - 15)) / 24);
      const tc = tamb + (poa * (noct - 20)) / 800;
      e += kWp * (poa / 1000) * (1 + gamma * (tc - 25)) * sysEff * dt;
      poaSum += poa * dt;
    }
    monthly.push(e * DAYS_IN_MONTH[m]);
    poaDay.push(poaSum / 1000);
  }
  return { monthly, annual: monthly.reduce((a, v) => a + v, 0), poa: poaDay };
}

/** Grid search of tilt/azimuth for this site's measured shading. */
export function bestOrientation(p) {
  let best = null;
  for (let tilt = 0; tilt <= 60; tilt += 5) {
    for (let az = 90; az <= 270; az += 15) {
      if (tilt === 0 && az !== 180) continue;
      const r = monthlyEnergy({ ...p, tilt, azimuth: az });
      if (!best || r.annual > best.annual) best = { tilt, azimuth: az, annual: r.annual };
    }
  }
  return best;
}

/** Combined 1-sigma uncertainty (fraction). Measuring the sky is what shrinks the shading term. */
export function uncertainty(measuredSky) {
  const weather = 0.05, model = 0.03, shade = measuredSky ? 0.03 : 0.1;
  return Math.sqrt(weather ** 2 + model ** 2 + shade ** 2);
}
