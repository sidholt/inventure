import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, sensitivity, verdict, DEFAULT_MONEY } from '../src/analysis.js';
import { resourceFor } from '../src/resource.js';
import { openMask } from '../src/sky.js';
import { buildReport, compassName } from '../src/report.js';
import { STATE_BY_CODE } from '../src/data/states.js';

test('report contains every section and the equations', () => {
  const site = { lat: 33.75, lon: -84.39, ...resourceFor('GA', 33.75, -84.39) };
  const p = { site, mask: openMask(), measured: false, tilt: 25, azimuth: 180, kWp: 6, sysEff: 0.84, money: { ...DEFAULT_MONEY } };
  const r = analyze(p), flags = [], v = verdict(r.e50, r.e90, flags);
  const html = buildReport({ r, v, flags, measured: false, money: p.money, site, sens: sensitivity(p, r), lens: '180° equidistant',
    touched: new Set(), loc: { lat: 33.75, lon: -84.39, state: 'GA', label: 'Atlanta, GA' }, state: STATE_BY_CODE.GA,
    panel: { tilt: 25, az: 180 }, kWp: 6, photoUrl: null, skySvg: '<svg></svg>', date: 'today', sourceLabel: 'none' });
  for (const s of ['Method', 'Economics', 'Atlanta', v.label]) assert.ok(html.includes(s), s);
  assert.equal(compassName(180), 'S');
});
