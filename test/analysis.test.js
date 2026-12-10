import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, sensitivity, financeParams, sizeForUse, DEFAULT_MONEY } from '../src/analysis.js';
import { resourceFor } from '../src/resource.js';
import { evaluate } from '../src/finance.js';

const site = (st, lat, lon) => ({ lat, lon, ...resourceFor(st, lat, lon) });
const P = (o = {}) => ({ site: site('GA', 33.75, -84.39), measured: false, tilt: 25, azimuth: 180, kWp: 6, sysEff: 0.84, money: { ...DEFAULT_MONEY }, ...o });

test('self-consumption cannot exceed household use', () => {
  const f = financeParams({ ...DEFAULT_MONEY, annualUse: 3000, usedAtHome: 0.9 }, 9000);
  assert.ok(Math.abs(f.selfCons - 3000 / 9000) < 1e-9);
  assert.equal(financeParams({ ...DEFAULT_MONEY, annualUse: 20000, usedAtHome: 0.6 }, 5000).selfCons, 0.6);
});

test('analysis is internally consistent', () => {
  const r = analyze(P());
  assert.ok(r.p90 < r.p50 && r.p50 <= r.open.annual);
  assert.ok(r.e50.npv > r.e90.npv);
  assert.ok(Math.abs(r.coverage - r.p50 / DEFAULT_MONEY.annualUse) < 1e-9);
  assert.ok(r.best.annual >= r.p50 - 1e-6);
});

test('a higher price, a cheaper install and an incentive each improve the economics', () => {
  const base = analyze(P({ withBest: false })).e50.npv;
  assert.ok(analyze(P({ withBest: false, money: { ...DEFAULT_MONEY, priceCents: 25 } })).e50.npv > base);
  assert.ok(analyze(P({ withBest: false, money: { ...DEFAULT_MONEY, costPerW: 2.2 } })).e50.npv > base);
  assert.ok(analyze(P({ withBest: false, money: { ...DEFAULT_MONEY, incentivePct: 30 } })).e50.npv > base);
});

test('state economics differ: California beats Washington for the same system', () => {
  const ca = site('CA', 36.74, -119.79), wa = site('WA', 47.6, -122.33);
  const money = (cents, cost, ex) => ({ ...DEFAULT_MONEY, priceCents: cents, costPerW: cost, exportPct: ex });
  const a = analyze(P({ site: ca, withBest: false, money: money(32, 3.2, 25) })), b = analyze(P({ site: wa, withBest: false, money: money(11.7, 3.0, 100) }));
  assert.ok(a.e50.npv > b.e50.npv, `CA ${a.e50.npv} vs WA ${b.e50.npv}`);
});

test('sensitivity rows move NPV in the expected direction and are sorted by swing', () => {
  const p = P({ withBest: false }), base = analyze(p), rows = sensitivity(p, base);
  const row = (l) => rows.find((r) => r.label === l);
  assert.ok(row('Electricity price').hi > row('Electricity price').lo);
  assert.ok(row('Installed cost').hi > row('Installed cost').lo);
  assert.ok(row('Energy produced').hi > row('Energy produced').lo);
  assert.ok(row('Discount rate').hi > row('Discount rate').lo);
  for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i - 1].hi - rows[i - 1].lo) >= Math.abs(rows[i].hi - rows[i].lo));
});

test('sizing to use', () => {
  assert.equal(Math.round(sizeForUse(10800, 1440)), 8);
  assert.equal(sizeForUse(1000, 0), 0);
});

test('finance params round-trip into evaluate', () => {
  const kwh = 8000, f = financeParams(DEFAULT_MONEY, kwh), e = evaluate(6, kwh, f);
  assert.ok(Number.isFinite(e.npv) && e.capex > 10000);
});
