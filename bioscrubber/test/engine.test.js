import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256 } from '../src/sha256.js';
import { append, firstBroken, toCsv } from '../src/records.js';
import { buildFloor, lanes, route, fits, CHASSIS, checkLayout, DEFAULT_ZONES } from '../src/facility.js';
import { blankLayout, cleanLayout, demoLayout } from '../src/layout.js';
import { createStore, apply, fromJsonl, toJsonl } from '../src/store.js';
import { startSession, runTo } from '../src/session.js';
import { planFor, recommend, DEFAULT_PLAN } from '../src/planner.js';

const base = '2026-03-02', at = (h) => h * 600; // hours -> ticks
const night = () => runTo(startSession({ base }), at(30));

test('sha256 matches node crypto at block boundaries and for unicode', () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'x'.repeat(1000), 'pH ≥ 6 °F']) assert.equal(sha256(s), createHash('sha256').update(s).digest('hex'));
});

test('record chain detects edits, removals and reordering', () => {
  const mk = () => { const l = []; for (let i = 0; i < 5; i++) append(l, { kind: 'clean', end: i }); return l; };
  assert.equal(firstBroken(mk()), null);
  const a = mk(); a[2].body.end = 99; assert.equal(firstBroken(a), 3);
  const b = mk(); b.splice(1, 1); assert.equal(firstBroken(b), 2);
  const c = mk(); [c[3], c[4]] = [c[4], c[3]]; assert.equal(firstBroken(c), 4);
});

test('csv neutralizes spreadsheet formulas and quotes', () => {
  const l = []; append(l, { kind: 'signoff', end: 1, by: '=HYPERLINK("x")' });
  assert.match(toCsv(l, String), /"'=HYPERLINK\(""x""\)"/);
});

test('a rack that is too low blocks the under-rack floor but not its aisles', () => {
  assert.equal(fits(7.4, CHASSIS['7']), false); assert.equal(fits(7.5, CHASSIS['7']), true);
  const f = buildFloor({ chassis: '7' });
  assert.equal(f.byId.B.reachable.length, f.byId.B.cells.length);
  assert.ok(f.byId.C.reachable.length < f.byId.C.cells.length);
  for (const z of 'ABCD') { const l = lanes(f, z); assert.equal(new Set(l).size, f.byId[z].reachable.length); assert.ok(route(f, f.docks[0], l[0])); }
});

test('one simulated night: every zone cleaned, chain intact, quarantine kept', () => {
  const s = night().store;
  for (const z of 'ABCD') {
    const r = s.records.find((q) => q.body.kind === 'clean' && q.body.zone === z)?.body;
    assert.ok(r, `zone ${z} cleaned`); assert.equal(r.cleanedSqft, r.reachSqft); assert.ok(r.bioAfter < r.bioBefore * 0.3);
  }
  assert.equal(firstBroken(s.records), null);
  assert.ok(Object.values(s.passes).every((p) => p.sterilized));
});

test('every seeded leak is found, near its true place, and rates are the right size', () => {
  const { store, sim } = night();
  const water = store.alerts.filter((a) => a.kind === 'water');
  for (const l of sim.leaks) {
    const hit = water.find((a) => Object.keys(a.members).some((m) => Math.hypot((m % 80) - (l.i % 80), ((m / 80) | 0) - ((l.i / 80) | 0)) <= 4));
    assert.ok(hit, `leak at ${l.i}`); assert.ok(hit.returned, 'seen again after recovery');
    if (store.floor.open[l.i]) assert.ok(hit.rate > l.gph * 0.3 && hit.rate < l.gph * 1.5, `rate ${hit.rate} vs ${l.gph}`);
  }
  assert.equal(water.length, sim.leaks.length, 'no false or duplicate alerts, drains ignored');
});

test('a repair is only closed after a rover finds the spot dry', () => {
  const ses = runTo(startSession({ base }), at(26));
  const a = ses.store.alerts.find((q) => q.kind === 'water' && q.zone === 'B');
  ses.act({ type: 'ack', alert: a.id, by: 'Sam' });
  ses.act({ type: 'repair', alert: a.id, by: 'Sam', note: 'new elbow' });
  assert.equal(a.status, 'repaired');
  runTo(ses, at(30));
  assert.equal(a.status, 'verified');
  assert.ok(ses.store.records.some((r) => r.body.kind === 'incident' && r.body.ref === a.id && r.body.note === 'new elbow'));
});

test('a repair that did not work is reopened', () => {
  const s = createStore({ type: 'facility', t: 0, base, name: 'x', chassis: '7', zones: DEFAULT_ZONES });
  const wet = (t, w) => [5, 6].forEach((x) => apply(s, { type: 'cell', t, rover: 'R1', pass: 'P', x, y: 1, wet: w, tempF: 65, rh: 60, co2: 800, bio: 10, bioAfter: 1, cleaned: true }));
  wet(1, 3); wet(40, 2); apply(s, { type: 'repair', t: 41, alert: 'W1', by: 'Sam' });
  wet(50, 1.2); assert.equal(s.alerts[0].status, 'repaired', 'left-over water is not a failed repair');
  wet(90, 2); assert.equal(s.alerts[0].status, 'acknowledged');
});

test('skipping sterilization between zones shows up on the record', () => {
  const s = createStore({ type: 'facility', t: 0, base, name: 'x', chassis: '7', zones: DEFAULT_ZONES });
  const cell = (t, x, y, pass) => apply(s, { type: 'cell', t, rover: 'R1', pass, x, y, wet: 0, tempF: 72, rh: 60, co2: 800, bio: 10, bioAfter: 1, cleaned: true });
  apply(s, { type: 'pass_start', t: 0, rover: 'R1', pass: 'P1', zone: 'A', kind: 'clean' }); cell(1, 3, 3, 'P1');
  apply(s, { type: 'pass_start', t: 2, rover: 'R1', pass: 'P2', zone: 'B', kind: 'clean' }); cell(3, 50, 3, 'P2');
  apply(s, { type: 'pass_end', t: 4, rover: 'R1', pass: 'P2', hoclPpm: 80, uvcDose: 20 });
  assert.equal(s.records[0].body.sterilized, false);
});

test('saved night and telemetry file both rebuild the same records', () => {
  const ses = runTo(startSession({ base }), at(25));
  ses.act({ type: 'ack', alert: 'W1', by: 'Sam' }); ses.act({ type: 'signoff', ref: 1, by: 'Sam' });
  runTo(ses, at(27));
  const sv = JSON.parse(JSON.stringify(ses.save()));
  const again = runTo(startSession(sv), sv.tick, sv.ops), last = (s) => s.records.at(-1).hash;
  assert.equal(last(again.store), last(ses.store));
  assert.equal(last(fromJsonl(toJsonl(ses.store))), last(ses.store));
});

test('bad telemetry files are refused with the line number', () => {
  const good = toJsonl(runTo(startSession({ base }), at(18.1)).store).split('\n');
  assert.throws(() => fromJsonl(''), /empty/);
  assert.throws(() => fromJsonl(good[1]), /facility header/);
  assert.throws(() => fromJsonl(good[0] + '\n{oops'), /Line 2/);
  assert.throws(() => fromJsonl(good[0] + '\n{"type":"cell","t":1100,"rover":"R1","pass":"P","x":900,"y":1}'), /Line 2/);
  assert.throws(() => fromJsonl(good[0] + '\n{"type":"__proto__","t":1100}'), /unknown/);
});

test('planner: tank cycle in the spec range, chassis trade-off, sensible fleet', () => {
  const lo = planFor(DEFAULT_PLAN, '7'), hi = planFor(DEFAULT_PLAN, '8.5');
  for (const p of [lo, hi]) assert.ok(p.tankMin >= 20 && p.tankMin <= 31, `${p.tankMin}`);
  assert.ok(lo.missed < hi.missed && hi.sqftHour >= lo.sqftHour);
  assert.ok(lo.units >= 3 && lo.units <= 10);
  assert.equal(recommend(DEFAULT_PLAN).chassis.id, '7');
  assert.equal(recommend({ ...DEFAULT_PLAN, zones: [{ id: 'A', name: 'Tall', sqft: 50000, clearanceIn: 18 }] }).chassis.id, '8.5', 'same reach: fewer dock trips wins');
  assert.ok(Math.abs(planFor({ ...DEFAULT_PLAN, price: lo.breakeven }, '7').net) < 1e-6);
  assert.equal(planFor({ ...DEFAULT_PLAN, zones: [] }, '7').units, 0);
});

// --- imported floors ---
const farm = () => { // an L of two rooms off a hall, taller than wide, nothing like the demo
  const l = blankLayout(100, 160, 'North house');
  l.zones.push({ id: 'A', name: 'Basil', clearanceIn: 12, x: 0, y: 0, w: 100, h: 60 }, { id: 'K', name: 'Lettuce', clearanceIn: 8, x: 0, y: 75, w: 60, h: 85 });
  for (let y = 5; y < 55; y += 10) l.racks.push({ x: 5, y, w: 90, h: 5 });
  for (let y = 80; y < 150; y += 10) l.racks.push({ x: 5, y, w: 50, h: 5 });
  l.walls.push({ x: 0, y: 60, w: 45, h: 2.5 }, { x: 55, y: 60, w: 45, h: 2.5 });
  l.docks.push({ x: 70, y: 65 }, { x: 80, y: 65 });
  return l;
};

test('demo floor drawn as a layout matches the built-in one', () => {
  const a = buildFloor({}), b = buildFloor({ layout: cleanLayout(JSON.parse(JSON.stringify(demoLayout()))) });
  for (const k of ['zone', 'rack', 'drain', 'wall', 'open', 'docks']) assert.deepEqual(a[k], b[k], k);
  assert.deepEqual(checkLayout(demoLayout()).errors, []);
});

test('an imported floor runs a night: zones cleaned, leaks found, file and save round-trip', () => {
  const l = farm(); assert.deepEqual(checkLayout(l).errors, []);
  const ses = runTo(startSession({ base, layout: l }), at(30)), s = ses.store;
  assert.equal(s.floor.W, 40); assert.equal(s.floor.H, 64); assert.equal(Object.keys(s.rovers).length, 2);
  for (const z of ['A', 'K']) { const r = s.records.find((q) => q.body.kind === 'clean' && q.body.zone === z)?.body; assert.ok(r, z); assert.equal(r.cleanedSqft, r.reachSqft); }
  for (const k of ses.sim.leaks) assert.ok(s.alerts.some((a) => a.kind === 'water' && Object.keys(a.members).some((m) => s.floor.dist(+m, k.i) <= 4)), `leak ${k.i}`);
  assert.ok(Object.values(s.passes).every((p) => p.sterilized));
  const last = s.records.at(-1).hash, sv = JSON.parse(JSON.stringify(ses.save()));
  assert.equal(fromJsonl(toJsonl(s)).records.at(-1).hash, last);
  assert.equal(runTo(startSession(sv), sv.tick, sv.ops).store.records.at(-1).hash, last);
});

test('layout checks catch what would strand a rover', () => {
  const bad = (f, re) => { const l = farm(); f(l); const c = checkLayout(l); assert.match([...c.errors, ...c.warnings].join('|'), re); return c; };
  bad((l) => { l.zones = []; }, /at least one zone/);
  bad((l) => { l.docks = []; }, /at least one dock/);
  bad((l) => { l.zones[1].y = 50; }, /A and K overlap/);
  bad((l) => { l.zones[1].id = 'A'; }, /both called A/);
  bad((l) => { l.racks[0].w = 500; }, /outside the floor/);
  bad((l) => { l.docks[0] = { x: 0, y: 60 }; }, /Dock 1 is inside a wall/);
  bad((l) => { l.docks[1] = { x: 0, y: 0 }; l.walls.push({ x: 45, y: 60, w: 10, h: 2.5 }); }, /Dock 2 has no way through/);
  bad((l) => { l.widthFt = 5000; }, /too big/);
  const c = bad((l) => { l.walls.push({ x: 45, y: 60, w: 10, h: 2.5 }); }, /Zone A cannot be reached/);
  assert.deepEqual(c.errors, []);
});

test('a walled-off zone is skipped, not logged as cleaned', () => {
  const l = farm(); l.walls.push({ x: 45, y: 60, w: 10, h: 2.5 });
  const s = runTo(startSession({ base, layout: l }), at(28)).store;
  assert.ok(s.records.length && s.records.every((r) => r.body.zone === 'K'));
});

test('layout files are rebuilt from known fields and refused when malformed', () => {
  const l = cleanLayout({ ...farm(), evil: 1, racks: [{ x: 1, y: 1.3, w: 4, h: 0.1, onclick: 'x' }] });
  assert.equal(l.evil, undefined); assert.deepEqual(l.racks[0], { x: 0, y: 2.5, w: 5, h: 2.5 });
  for (const q of [null, [], {}, { ...farm(), racks: [{ x: 'a' }] }, { ...farm(), zones: [{ id: '__proto__', name: 'x', clearanceIn: 9, x: 0, y: 0, w: 5, h: 5 }] }, { ...farm(), widthFt: Infinity }]) assert.throws(() => cleanLayout(q));
});

test('the largest allowed floor still simulates quickly', () => {
  const l = blankLayout(500, 500, 'Big');
  l.zones.push({ id: 'A', name: 'All', clearanceIn: 12, x: 0, y: 0, w: 500, h: 480 }); l.docks.push({ x: 0, y: 490 }, { x: 250, y: 490 });
  const t = Date.now(); runTo(startSession({ base, layout: l }), at(26)); assert.ok(Date.now() - t < 8000, `${Date.now() - t} ms`);
});
