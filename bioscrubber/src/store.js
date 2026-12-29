// Everything the console knows, derived only from the event log. Real rovers and the
// simulator speak the same events, so swapping one for the other changes nothing here.
import { CELL_SQFT, GAL_PER_MM, CHASSIS, buildFloor, checkLayout } from './facility.js';
import { cleanLayout } from './layout.js';
import { append } from './records.js';
import { sha256 } from './sha256.js';

export const LIMITS = { wetMm: 1, minCells: 2, mergeCells: 4, rhPct: 85, co2Ppm: 1500, airCells: 10, settleMin: 20 };
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;

export function createStore(header) {
  const floor = buildFloor(header);
  const f = () => new Float32Array(floor.n).fill(NaN);
  return {
    header, floor, events: [header], t: header.t, rovers: {}, passes: {}, alerts: [], records: [], suspects: {}, lastSterile: {}, lastZone: {},
    cells: { wet: f(), bio: f(), bioBefore: f(), temp: f(), rh: f(), co2: f(), seen: f(), cleaned: f() },
  };
}

export const isLive = (a) => ['open', 'acknowledged', 'repaired'].includes(a.status);
const log = (a, t, text) => a.timeline.push({ t, text });

function closeAlert(s, a, t, status, text) {
  a.status = status; a.closedAt = t; log(a, t, text);
  append(s.records, { kind: 'incident', zone: a.zone, start: a.openedAt, end: t, ref: a.id, outcome: status, peakSqft: a.peakSqft,
    rateGph: a.rate, waterGal: r2(a.recovered), acknowledgedAt: a.ackAt, repairedAt: a.repairedAt, by: a.by, note: a.note });
}

function onWater(s, e, i, zone, prevCleaned) {
  const wet = e.wet >= LIMITS.wetMm, gal = e.wet * GAL_PER_MM;
  let a = s.alerts.find((q) => q.kind === 'water' && isLive(q) && q.zone === zone
    && (i in q.members || (wet && Object.keys(q.members).some((m) => s.floor.dist(+m, i) <= LIMITS.mergeCells))));
  if (!a) {
    if (!wet) return;
    // One wet cell may be a splash: raise an alert once a second one is wet close by, or once
    // the same cell is wet again after being dried (a slow drip can stay inside one cell).
    const old = (s.suspects[zone] ?? []).filter((q) => e.t - q.t < 240);
    const again = old.some((q) => q.i === i && prevCleaned >= q.t && e.t - prevCleaned >= LIMITS.settleMin);
    const list = old.filter((q) => q.i !== i);
    list.push({ i, t: e.t, wet: e.wet, gal: e.cleaned ? gal : 0, temp: e.tempF });
    s.suspects[zone] = list;
    const group = list.filter((q) => s.floor.dist(q.i, i) <= LIMITS.mergeCells);
    if (group.length < LIMITS.minCells && !again) return;
    s.suspects[zone] = list.filter((q) => !group.includes(q));
    a = { id: `W${s.alerts.filter((q) => q.kind === 'water').length + 1}`, kind: 'water', zone, status: 'open', openedAt: e.t, rover: e.rover,
      members: {}, peakSqft: 0, rate: null, recovered: 0, returned: false, coldF: 0, timeline: [] };
    for (const g of group) { a.members[g.i] = { wet: true, everWet: true, t: g.t, rate: 0 }; a.recovered += g.gal; a.coldF = Math.max(a.coldF, 72 - g.temp); }
    log(a, e.t, `${e.rover} found standing water`);
    if (again) {
      a.returned = true; a.members[i].rate = (gal / (e.t - prevCleaned)) * 60; a.rate = r1(a.members[i].rate);
      log(a, e.t, 'Same spot was wet and dried earlier, so something is still leaking');
    }
    s.alerts.push(a);
  } else {
    const m = (a.members[i] ??= { wet: false, t: e.t, rate: 0 });
    const gap = e.t - prevCleaned;
    if (Number.isFinite(gap) && gap >= LIMITS.settleMin) {
      m.rate = (gal / gap) * 60;
      const total = Object.values(a.members).reduce((q, v) => q + v.rate, 0);
      if (wet) {
        if (a.returned || m.everWet) a.rate = r1(total);
        if (!a.returned && m.everWet) { a.returned = true; log(a, e.t, 'Water came back after it was recovered, so something is still leaking'); }
        if (a.status === 'repaired' && prevCleaned > a.repairedAt) {
          a.status = 'acknowledged'; a.repairedAt = null; log(a, e.t, 'Still wet after the repair, reopened');
        }
      }
      m.settledDry = !wet;
    } else m.settledDry = false;
    m.wet = wet; m.everWet ||= wet; m.t = e.t;
    if (wet) a.coldF = Math.max(a.coldF, 72 - e.tempF);
    if (e.cleaned) a.recovered += gal;
  }
  const wetCells = Object.values(a.members).filter((m) => m.wet).length;
  a.peakSqft = Math.max(a.peakSqft, r1(wetCells * CELL_SQFT));
  if (Object.values(a.members).every((m) => m.settledDry && (a.repairedAt == null || m.t > a.repairedAt))) {
    if (a.status === 'repaired') closeAlert(s, a, e.t, 'verified', `${e.rover} rechecked every spot: dry`);
    else closeAlert(s, a, e.t, 'cleared', `${e.rover} rechecked every spot: dry, no repair needed`);
  }
}

function airCheck(s, zone, t, rover) {
  const { rh, co2 } = s.cells, bad = s.floor.byId[zone].reachable.filter((i) => rh[i] >= LIMITS.rhPct || co2[i] >= LIMITS.co2Ppm);
  const a = s.alerts.find((q) => q.kind === 'air' && q.zone === zone && isLive(q));
  if (bad.length >= LIMITS.airCells) {
    const members = Object.fromEntries(bad.map((i) => [i, { wet: false, t }]));
    const peak = { peakSqft: r1(bad.length * CELL_SQFT), rh: Math.round(Math.max(...bad.map((i) => rh[i]))), co2: Math.round(Math.max(...bad.map((i) => co2[i]))) };
    if (a) Object.assign(a, { members }, peak);
    else {
      const b = { id: `F${s.alerts.filter((q) => q.kind === 'air').length + 1}`, kind: 'air', zone, status: 'open', openedAt: t, rover, members, recovered: 0, rate: null, timeline: [], ...peak };
      log(b, t, `${rover} mapped a stagnant pocket`); s.alerts.push(b);
    }
  } else if (a) closeAlert(s, a, t, a.status === 'repaired' ? 'verified' : 'cleared', 'Air readings are back inside limits');
}

const mean = (list) => list.length ? r1(list.reduce((q, v) => q + v, 0) / list.length) : null;

const handlers = {
  rover(s, e) { s.rovers[e.rover] = { ...s.rovers[e.rover], ...e }; },
  dock(s, e) { s.lastSterile[e.rover] = e.t; },
  pass_start(s, e) {
    // Quarantine check: a rover coming from another zone must have been sterilized since.
    const from = s.lastZone[e.rover];
    const ok = !from || from.zone === e.zone || (s.lastSterile[e.rover] ?? -1) >= from.t;
    s.passes[e.pass] = { ...e, start: e.t, sterilized: ok, seen: new Set(), before: {}, after: {}, water: 0 };
  },
  cell(s, e) {
    const i = s.floor.idx(e.x, e.y), c = s.cells, zone = s.floor.zone[i], prev = c.cleaned[i];
    c.wet[i] = e.wet; c.temp[i] = e.tempF; c.rh[i] = e.rh; c.co2[i] = e.co2; c.seen[i] = e.t; c.bio[i] = e.cleaned ? e.bioAfter : e.bio;
    if (e.cleaned) { c.bioBefore[i] = e.bio; c.cleaned[i] = e.t; }
    if (!zone) return;
    s.lastZone[e.rover] = { zone, t: e.t };
    const p = s.passes[e.pass];
    if (p) { p.seen.add(i); if (e.cleaned) { p.before[i] = e.bio; p.after[i] = e.bioAfter; p.water += e.wet * GAL_PER_MM; } }
    if (!s.floor.drain[i]) onWater(s, e, i, zone, prev); // drains are meant to be wet
  },
  pass_end(s, e) {
    const p = s.passes[e.pass];
    if (!p) return;
    p.end = e.t;
    if (p.kind === 'recheck') return;
    airCheck(s, p.zone, e.t, p.rover);
    const z = s.floor.byId[p.zone], maps = { before: p.before, after: p.after };
    const scrub = p.kind === 'clean', rec = append(s.records, {
      kind: p.kind, zone: p.zone, rover: p.rover, start: p.start, end: e.t, pass: e.pass, zoneSqft: Math.round(z.cells.length * CELL_SQFT),
      reachSqft: Math.round(z.reachable.length * CELL_SQFT), seenSqft: Math.round(p.seen.size * CELL_SQFT), cleanedSqft: Math.round(Object.keys(p.before).length * CELL_SQFT),
      bioBefore: scrub ? mean(Object.values(p.before)) : null, bioAfter: scrub ? mean(Object.values(p.after)) : null, hoclPpm: e.hoclPpm, uvcDose: e.uvcDose,
      sterilized: p.sterilized, waterGal: r2(p.water), mapHash: sha256(JSON.stringify(maps)),
    });
    p.record = rec.seq;
  },
  ack(s, e) {
    const a = s.alerts.find((q) => q.id === e.alert);
    if (a?.status !== 'open') return;
    a.status = 'acknowledged'; a.ackAt = e.t; a.by = e.by; log(a, e.t, `${e.by} acknowledged`);
  },
  repair(s, e) {
    const a = s.alerts.find((q) => q.id === e.alert);
    if (!a || !['open', 'acknowledged'].includes(a.status)) return;
    a.ackAt ??= e.t; a.status = 'repaired'; a.repairedAt = e.t; a.by = e.by; a.note = e.note || undefined;
    for (const m of Object.values(a.members)) m.settledDry = false;
    log(a, e.t, `${e.by} marked it fixed${e.note ? `: ${e.note}` : ''}`);
  },
  signoff(s, e) {
    const rec = s.records[e.ref - 1];
    if (!rec || rec.body.kind === 'signoff' || signedBy(s, e.ref)) return;
    append(s.records, { kind: 'signoff', zone: rec.body.zone, end: e.t, ref: e.ref, by: e.by, note: e.note || undefined, signedHash: rec.hash });
  },
  tick() {},
};
export const signedBy = (s, seq) => s.records.find((r) => r.body.kind === 'signoff' && r.body.ref === seq)?.body.by;

export function apply(s, e) {
  s.t = Math.max(s.t, e.t);
  if (e.type !== 'tick') s.events.push(e);
  handlers[e.type]?.(s, e);
}

export function zoneSummary(s, id) {
  const z = s.floor.byId[id], c = s.cells, seen = z.reachable.filter((i) => c.seen[i] >= 0);
  const last = Object.values(s.passes).filter((p) => p.zone === id && p.kind === 'clean' && p.end !== undefined).pop();
  const humid = seen.filter((i) => c.rh[i] >= LIMITS.rhPct || c.co2[i] >= LIMITS.co2Ppm).length;
  return { ...z, reachPct: Math.round((100 * z.reachable.length) / z.cells.length), lastClean: last?.end ?? null,
    before: last ? s.records[last.record - 1].body.bioBefore : null, after: last ? s.records[last.record - 1].body.bioAfter : null,
    bioNow: mean(seen.map((i) => c.bio[i])), humidSqft: Math.round(humid * CELL_SQFT) };
}

// --- telemetry files: one JSON event per line, the first being the facility header ---
const num = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;
const str = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;
const goodLayout = (e) => { try { e.layout = cleanLayout(e.layout); return !checkLayout(e.layout, e.chassis).errors.length; } catch { return false; } };
const CHECK = {
  facility: (e) => str(e.name) && /^\d{4}-\d\d-\d\d$/.test(e.base) && typeof e.chassis === 'string' && Object.hasOwn(CHASSIS, e.chassis) && (e.layout !== undefined ? goodLayout(e) : Array.isArray(e.zones) && e.zones.length === 4
    && e.zones.every((z, k) => z && z.id === 'ABCD'[k] && str(z.name, 60) && num(z.clearanceIn, 0, 200))),
  rover: (e, f) => str(e.rover, 20) && num(e.x, 0, f.W - 1) && num(e.y, 0, f.H - 1) && str(e.state, 20) && num(e.battery, 0, 100) && num(e.clean, 0, 1) && num(e.dirty, 0, 1),
  dock: (e) => str(e.rover, 20),
  pass_start: (e, f) => str(e.rover, 20) && str(e.pass, 40) && typeof e.zone === 'string' && Object.hasOwn(f.byId, e.zone) && ['clean', 'patrol', 'recheck'].includes(e.kind),
  pass_end: (e) => str(e.pass, 40) && num(e.hoclPpm, 0, 10000) && num(e.uvcDose, 0, 100000),
  cell: (e, f) => str(e.rover, 20) && str(e.pass, 40) && Number.isInteger(e.x) && num(e.x, 0, f.W - 1) && Number.isInteger(e.y) && num(e.y, 0, f.H - 1)
    && num(e.wet, 0, 500) && num(e.bio, 0, 100) && num(e.tempF, -40, 200) && num(e.rh, 0, 100) && num(e.co2, 0, 100000)
    && typeof e.cleaned === 'boolean' && (!e.cleaned || num(e.bioAfter, 0, 100)),
  ack: (e) => str(e.alert, 20) && str(e.by, 80),
  repair: (e) => str(e.alert, 20) && str(e.by, 80) && (!e.note || str(e.note, 500)),
  signoff: (e) => Number.isInteger(e.ref) && str(e.by, 80) && (!e.note || str(e.note, 500)),
};
export const toJsonl = (s) => s.events.map((e) => JSON.stringify(e)).join('\n');

export function fromJsonl(text) {
  const lines = text.split(/\r?\n/);
  let s = null, prev = 0;
  lines.forEach((line, k) => {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { throw new Error(`Line ${k + 1} is not valid JSON.`); }
    if (!e || typeof e !== 'object' || !Object.hasOwn(CHECK, String(e.type))) throw new Error(`Line ${k + 1} has an unknown event type.`);
    if (!s && e.type !== 'facility') throw new Error('The first line must be the facility header.');
    if (!num(e.t, 0, 1e7) || !CHECK[e.type](e, s?.floor)) throw new Error(`Line ${k + 1} (${e.type}) has a missing or out-of-range value.`);
    if (!s) { s = createStore(e); prev = e.t; return; }
    if (e.type === 'facility') throw new Error(`Line ${k + 1} repeats the facility header.`);
    if (e.t < prev) throw new Error(`Line ${k + 1} goes back in time.`);
    prev = e.t; apply(s, e);
  });
  if (!s) throw new Error('The file is empty.');
  return s;
}
