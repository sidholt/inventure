// Fleet sizing and labor economics. Same rates as the simulator, so the two agree.
import { CHASSIS, fits } from './facility.js';
import { RATES } from './sim.js';

export const DEFAULT_PLAN = {
  zones: [
    { id: 'A', name: 'Vertical racks', sqft: 40000, clearanceIn: 8.5 },
    { id: 'B', name: 'NFT benches', sqft: 25000, clearanceIn: 18 },
    { id: 'C', name: 'Microgreen racks', sqft: 10000, clearanceIn: 7 },
    { id: 'D', name: 'Mushroom shelves', sqft: 25000, clearanceIn: 12 },
  ],
  underPct: 55, hours: 12, manualHours: 70, wage: 21, price: 1200,
};

export function planFor(plan, chassisId) {
  const ch = CHASSIS[chassisId], under = plan.underPct / 100;
  const zones = plan.zones.map((z) => { const ok = fits(z.clearanceIn, ch); return { ...z, fits: ok, gapIn: z.clearanceIn - ch.heightIn, reached: z.sqft * (ok ? 1 : 1 - under) }; });
  const total = plan.zones.reduce((q, z) => q + z.sqft, 0), reached = zones.reduce((q, z) => q + z.reached, 0);
  const tankMin = (ch.tankGal / RATES.galPer1000Sqft) * 1000 / RATES.cleanSqftMin;
  // Charging overlaps the dock service stop; only the remainder costs extra time.
  const chargePerTank = tankMin * (RATES.chargeMin / RATES.batteryMin);
  const cycle = tankMin + Math.max(RATES.serviceMin, chargePerTank);
  const sqftHour = RATES.cleanSqftMin * 60 * (tankMin / cycle);
  const units = reached > 0 && plan.hours > 0 ? Math.ceil(reached / (sqftHour * plan.hours) - 1e-9) : 0;
  const labor = plan.manualHours * plan.wage * (52 / 12) * (total ? reached / total : 0);
  return { chassis: ch, zones, total, reached, missed: total - reached, tankMin, sqftHour, units,
    trips: units ? Math.ceil(reached / (RATES.cleanSqftMin * tankMin) - 1e-9) : 0,
    labor, subscription: units * plan.price, net: labor - units * plan.price, breakeven: units ? labor / units : 0 };
}

// Floor left dirty matters more than unit count, so compare that first.
export function recommend(plan) {
  const [a, b] = ['7', '8.5'].map((c) => planFor(plan, c));
  if (Math.abs(a.missed - b.missed) > 1) return a.missed < b.missed ? a : b;
  if (a.units !== b.units) return a.units < b.units ? a : b;
  return b.trips < a.trips ? b : a;
}
