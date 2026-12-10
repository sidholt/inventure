// Solar resource for a location: monthly mean daily horizontal sunshine and air temperature.
// Online: NREL PVWatts monthly values. Offline: the state's annual mean, shaped over the year by the sun's geometry
// (extraterrestrial irradiation) and a regional clearness pattern. The offline path is an estimate; it says so.
import { monthlyH0 } from './solar.js';
import { DAYS_IN_MONTH } from './solar.js';
import { monthlyTemps, PRESETS } from './yield.js';
import { STATE_BY_CODE } from './data/states.js';

// Monthly clearness relative to its annual mean (Jan..Dec).
const atl = PRESETS.atlanta;
const humidRaw = monthlyH0(atl.lat, atl.lon).map((h0, i) => atl.ghi[i] / h0); // clearness pattern of a humid eastern city
const humidMean = humidRaw.reduce((a, v) => a + v, 0) / 12;
export const CLEARNESS_PATTERN = {
  humid: humidRaw.map((v) => v / humidMean),
  dryWest: [0.72, 0.8, 0.9, 1.0, 1.07, 1.12, 1.18, 1.15, 1.08, 0.95, 0.78, 0.68], // dry summers, cloudy winters
  arid: [0.9, 0.94, 0.98, 1.03, 1.08, 1.1, 1.0, 1.0, 1.02, 1.0, 0.94, 0.9],        // sunny year round, summer monsoon dip
};

/** Monthly GHI (kWh/m2/day) whose day-weighted annual mean equals `annual`, shaped by sun geometry and a clearness pattern. */
export function shapedMonthlyGhi(lat, lon, annual, pattern = CLEARNESS_PATTERN.humid) {
  const h0 = monthlyH0(lat, lon);
  const raw = h0.map((h, i) => h * pattern[i]);
  const mean = raw.reduce((a, v, i) => a + v * DAYS_IN_MONTH[i], 0) / 365;
  return raw.map((v) => (v * annual) / mean);
}

/**
 * @param {string} stateCode
 * @param {{ghi:number[]}|null} nrel live monthly data when available
 */
export function resourceFor(stateCode, lat, lon, nrel = null) {
  const st = STATE_BY_CODE[stateCode] ?? STATE_BY_CODE.GA;
  const temps = monthlyTemps(lat, st.t, 10);
  if (nrel) return { ghi: nrel.ghi, temps, source: nrel.source, annualGhi: annualMean(nrel.ghi) };
  const ghi = shapedMonthlyGhi(lat, lon, st.ghi, CLEARNESS_PATTERN[st.climate]);
  return { ghi, temps, source: `${st.name} average`, annualGhi: st.ghi };
}
export const annualMean = (ghi) => ghi.reduce((a, v, i) => a + v * DAYS_IN_MONTH[i], 0) / 365;
