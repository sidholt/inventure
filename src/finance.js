// Cash-flow model and go / maybe / no-go verdict.

export const DEFAULT_FIN = {
  costPerW: 2.8,      // installed $/W DC, before incentives (editable: use the installer's real quote)
  incentivePct: 0,    // % of capex. Verify current federal/state rules; residential 25D ended for 2026 expenditures.
  rate: 0.15,         // retail $/kWh
  exportRate: 0.05,   // $/kWh for exported energy
  selfCons: 0.7,      // share of generation consumed on site
  escal: 0.025,       // retail rate escalation / yr
  degr: 0.005,        // module degradation / yr
  omPerKw: 15,        // $/kWp/yr
  omInflation: 0.02,
  invYear: 12,        // inverter replacement year
  invCostPerW: 0.25,  // $/W
  years: 25,
  discount: 0.06,
};

export function cashflows(kWp, year1kWh, f = DEFAULT_FIN) {
  const capex = kWp * 1000 * f.costPerW * (1 - f.incentivePct / 100);
  const flows = [-capex], energy = [0];
  for (let y = 1; y <= f.years; y++) {
    const kwh = year1kWh * (1 - f.degr) ** (y - 1);
    const value = kwh * (f.selfCons * f.rate * (1 + f.escal) ** (y - 1) + (1 - f.selfCons) * f.exportRate);
    const cost = f.omPerKw * kWp * (1 + f.omInflation) ** (y - 1) + (y === f.invYear ? kWp * 1000 * f.invCostPerW : 0);
    flows.push(value - cost);
    energy.push(kwh);
  }
  return { capex, flows, energy };
}

export const npv = (rate, flows) => flows.reduce((a, c, t) => a + c / (1 + rate) ** t, 0);

export function irr(flows) {
  let lo = -0.9, hi = 1.0;
  if (npv(lo, flows) * npv(hi, flows) > 0) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo, flows) * npv(mid, flows) <= 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

export function paybackYears(flows) {
  let cum = flows[0];
  for (let t = 1; t < flows.length; t++) {
    const next = cum + flows[t];
    if (next >= 0) return t - 1 + -cum / flows[t];
    cum = next;
  }
  return null;
}

export function evaluate(kWp, year1kWh, f = DEFAULT_FIN) {
  const { capex, flows, energy } = cashflows(kWp, year1kWh, f);
  const cum = [];
  flows.reduce((a, c, i) => (cum[i] = a + c), 0);
  // LCOE: PV(capex + O&M + inverter) / PV(energy), at the discount rate
  const costs = flows.map((_, t) => {
    if (t === 0) return capex;
    return f.omPerKw * kWp * (1 + f.omInflation) ** (t - 1) + (t === f.invYear ? kWp * 1000 * f.invCostPerW : 0);
  });
  const lcoe = npv(f.discount, costs) / npv(f.discount, energy);
  return {
    capex, flows, cum, lcoe,
    npv: npv(f.discount, flows),
    irr: irr(flows),
    payback: paybackYears(flows),
    lifetimeKWh: energy.reduce((a, v) => a + v, 0),
    netSavings: flows.reduce((a, v) => a + v, 0),
  };
}

/**
 * GO: still NPV-positive at P90. MAYBE: NPV-positive at P50 only. NO-GO: NPV <= 0 at P50.
 * Plus hard flags that downgrade GO regardless of money.
 */
export function verdict(p50, p90, flags = []) {
  const hard = flags.filter((x) => x.level === 'block');
  if (p50.npv <= 0) return { label: 'NO-GO', reason: 'NPV is negative at the expected (P50) yield.' };
  if (hard.length) return { label: 'MAYBE', reason: hard[0].text };
  if (p90.npv > 0) return { label: 'GO', reason: 'NPV stays positive even at the conservative (P90) yield.' };
  return { label: 'MAYBE', reason: 'Pays off at the expected yield but not at the conservative (P90) yield.' };
}
