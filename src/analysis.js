// One place that turns (site, sky mask, panel, money) into every number the app and the report show.
import { monthlyEnergy, bestOrientation, uncertainty } from './yield.js';
import { skyViewFactor, openMask } from './sky.js';
import { DEFAULT_FIN, evaluate, verdict } from './finance.js';

export const DEFAULT_MONEY = {
  costPerW: 2.9, incentivePct: 0, priceCents: 15, exportPct: 40, usedAtHome: 0.6, annualUse: 10800,
  escal: 0.025, discount: 0.06, degr: DEFAULT_FIN.degr, omPerKw: DEFAULT_FIN.omPerKw, years: DEFAULT_FIN.years,
};

/** Money inputs -> the finance model's parameters for a given year-one energy. Self-use cannot exceed household use. */
export function financeParams(m, kwh) {
  const rate = m.priceCents / 100;
  const selfCons = Math.max(0, Math.min(m.usedAtHome, kwh > 0 ? m.annualUse / kwh : 1));
  return {
    ...DEFAULT_FIN, costPerW: m.costPerW, incentivePct: m.incentivePct, rate, exportRate: rate * (m.exportPct / 100), selfCons,
    escal: m.escal, degr: m.degr, omPerKw: m.omPerKw, discount: m.discount, years: m.years,
  };
}

/** The system size (kW) that would produce `coverage` of the household's annual use at a given specific yield (kWh/kW). */
export const sizeForUse = (annualUse, specificYield, coverage = 1) => (specificYield > 0 ? (annualUse * coverage) / specificYield : 0);

/**
 * @param {{site:{lat,lon,ghi,temps}, mask?, measured:boolean, tilt:number, azimuth:number, kWp:number, sysEff:number, money:object, withBest?:boolean}} p
 */
export function analyze(p) {
  const { site, measured, tilt, azimuth, kWp, sysEff, money } = p;
  const mask = p.mask ?? openMask();
  const common = { ...site, tilt, azimuth, kWp, sysEff };
  const shaded = monthlyEnergy({ ...common, mask }), open = monthlyEnergy(common);
  const sigma = uncertainty(measured), p50 = shaded.annual, p90 = p50 * (1 - 1.2816 * sigma);
  const f50 = financeParams(money, p50), f90 = financeParams(money, p90);
  const e50 = evaluate(kWp, p50, f50), e90 = evaluate(kWp, p90, f90);
  const best = p.withBest === false ? null : bestOrientation({ ...common, mask });
  return {
    shaded, open, loss: 1 - p50 / open.annual, svf: skyViewFactor(mask), sigma, p50, p90, e50, e90, f50, f90,
    specificYield: p50 / kWp, coverage: money.annualUse > 0 ? p50 / money.annualUse : 0, best,
    bestGain: best ? best.annual / p50 - 1 : 0, common, mask,
  };
}

/**
 * One-at-a-time sensitivity of NPV (at the expected yield) to the inputs people argue about.
 * Returns rows sorted by swing, each with the low/high input labels and the resulting NPV.
 */
export function sensitivity(p, base) {
  const { kWp, money } = p, p50 = base.p50;
  const npvWith = (m, kwh = p50) => evaluate(kWp, kwh, financeParams(m, kwh)).npv;
  const up = (v, d) => v * (1 + d);
  const cases = [
    { label: 'Electricity price', lo: [`${(money.priceCents * 0.8).toFixed(1)}¢`, { ...money, priceCents: up(money.priceCents, -0.2) }], hi: [`${(money.priceCents * 1.2).toFixed(1)}¢`, { ...money, priceCents: up(money.priceCents, 0.2) }] },
    { label: 'Installed cost', lo: [`$${(money.costPerW * 1.2).toFixed(2)}/W`, { ...money, costPerW: up(money.costPerW, 0.2) }], hi: [`$${(money.costPerW * 0.8).toFixed(2)}/W`, { ...money, costPerW: up(money.costPerW, -0.2) }] },
    { label: 'Price increase per year', lo: [`${(Math.max(0, money.escal - 0.02) * 100).toFixed(1)}%`, { ...money, escal: Math.max(0, money.escal - 0.02) }], hi: [`${((money.escal + 0.02) * 100).toFixed(1)}%`, { ...money, escal: money.escal + 0.02 }] },
    { label: 'Used at home', lo: [`${(Math.max(0, money.usedAtHome - 0.2) * 100).toFixed(0)}%`, { ...money, usedAtHome: Math.max(0, money.usedAtHome - 0.2) }], hi: [`${(Math.min(1, money.usedAtHome + 0.2) * 100).toFixed(0)}%`, { ...money, usedAtHome: Math.min(1, money.usedAtHome + 0.2) }] },
    { label: 'Discount rate', lo: [`${((money.discount + 0.02) * 100).toFixed(1)}%`, { ...money, discount: money.discount + 0.02 }], hi: [`${(Math.max(0, money.discount - 0.02) * 100).toFixed(1)}%`, { ...money, discount: Math.max(0, money.discount - 0.02) }] },
  ];
  const rows = cases.map((c) => ({ label: c.label, loLabel: c.lo[0], hiLabel: c.hi[0], lo: npvWith(c.lo[1]), hi: npvWith(c.hi[1]) }));
  rows.push({ label: 'Energy produced', loLabel: '-10%', hiLabel: '+10%', lo: npvWith(money, p50 * 0.9), hi: npvWith(money, p50 * 1.1) });
  return rows.sort((a, b) => Math.abs(b.hi - b.lo) - Math.abs(a.hi - a.lo));
}

export { verdict };
