// Stand-in for the hardware: hidden floor physics plus three rovers. The only thing it
// hands the console is telemetry events; the console never sees the true leak list.
import { CELL_SQFT, GAL_PER_MM, buildFloor, lanes, route, neighbors } from './facility.js';
import { LIMITS } from './store.js';

export const RATES = {
  cleanSqftMin: 56,    // 16 in squeegee at 1 ft/s, 70% after overlap and turns
  patrolSqftMin: 112, transitCellsMin: 24,
  galPer1000Sqft: 1, serviceMin: 6, // dump, refill, wheel bath and UV-C
  batteryMin: 180, chargeMin: 72,
};
const STEP = 0.1;

// Share the zones out in order, so each rover gets a run of neighbors of about equal area.
export function assign(floor) {
  const left = floor.zones.filter((z) => z.reachable.length), n = floor.docks.length;
  return floor.docks.map((_, k) => {
    const goal = left.reduce((q, z) => q + z.cells.length, 0) / (n - k), mine = [];
    let sum = 0;
    while (left.length && (k === n - 1 || !mine.length || Math.abs(sum + left[0].cells.length - goal) < Math.abs(sum - goal))) { const z = left.shift(); sum += z.cells.length; mine.push(z.id); }
    return mine;
  });
}

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;

export function createSim(header, emit, seed = 7) {
  const floor = buildFloor(header), rand = rng(seed), { W, H, n, dist: cheb } = floor, own = Boolean(header.layout), live = floor.zones.filter((z) => z.reachable.length), tank = floor.chassis.tankGal;
  const wet = new Float32Array(n), bio = new Float32Array(n), rh = new Float32Array(n), co2 = new Float32Array(n);
  const spots = Array.from({ length: Math.max(16, Math.round(n / 200)) }, () => [rand() * W, rand() * H, 3 + rand() * 5, 15 + rand() * 35]);
  // Trouble spots on an imported floor: under racks where there are any, spread over the zones.
  const place = rng(seed + 1), some = (z) => { const under = z.cells.filter((i) => floor.rack[i] && !floor.drain[i] && neighbors(floor, i).some((j) => floor.linked[j])), l = under.length ? under : z.reachable; return l[Math.floor(place() * l.length)]; };
  const spot = (k) => live[k % live.length];
  const pocket = own ? some(live[live.length - 1]) : 0;
  const pockets = own ? [[pocket % W, (pocket / W) | 0, 5, 23, 850]] : [[8, 33, 5, 23, 850], [70, 29, 4, 10, 420]];
  for (let i = 0; i < n; i++) {
    const x = i % W, y = (i / W) | 0;
    bio[i] = Math.min(95, 8 + rand() * 10 + floor.rack[i] * 8 + spots.reduce((q, [a, b, s, h]) => q + h * Math.exp(-((x - a) ** 2 + (y - b) ** 2) / (2 * s * s)), 0));
    rh[i] = 68 + (floor.rack[i] ? 4 : 0); co2[i] = 820;
    for (const [a, b, s, dr, dc] of pockets) { const g = Math.exp(-((x - a) ** 2 + (y - b) ** 2) / (2 * s * s)); rh[i] += dr * g; co2[i] += dc * g; }
    if (floor.drain[i]) wet[i] = 1.6;
  }
  const at = (z, c, r) => floor.idx(floor.byId[z].x0 + c, floor.byId[z].y0 + r);
  const leaks = own ? [[1170, 0.8], [1420, 2.4], [1260, 1.6], [1500, 0.9]].map(([from, gph], k) => ({ i: some(spot(k)), from, gph })) : [
    { i: at('A', 25, 4), from: 1170, gph: 0.8 }, { i: at('B', 11, 7), from: 1420, gph: 2.4 },
    { i: at('C', 28, 13), from: 1260, gph: 1.6 }, { i: at('D', 21, 5), from: 1500, gph: 0.9 },
  ];
  const homes = assign(floor), rovers = floor.docks.map((dock, k) => ({ id: `R${k + 1}`, home: homes[k], dock, at: dock, state: 'docked', battery: 100, clean: tank, dirty: 0, budget: 0, wait: 0, path: [], job: null, k: 0 }));
  const sim = { tick: Math.round(header.t / STEP), leaks, rovers };
  let queue = [], passNo = 0, t = header.t;
  const send = (type, o) => emit({ type, t: r1(t), ...o });
  const report = (r) => send('rover', { rover: r.id, x: r.at % W, y: (r.at / W) | 0, state: r.state, zone: r.job?.zone ?? null, battery: Math.round(r.battery), clean: r2(r.clean / tank), dirty: r2(Math.min(1, r.dirty / (tank * 1.4))) });
  const enqueue = (kind, zone, due = t, focus = null) => {
    if (kind !== 'recheck' && (queue.some((j) => j.kind === kind && j.zone === zone) || rovers.some((r) => r.job?.kind === kind && r.job.zone === zone))) return;
    if (kind === 'recheck' && queue.some((j) => j.kind === kind && j.zone === zone && Math.abs(j.due - due) < 20 && cheb(j.focus, focus) <= 4)) return;
    queue.push({ kind, zone, due, focus });
  };

  function physics() { // once a minute
    const m = Math.round(t), day = m % 1440;
    if (day === 1200) live.forEach((z) => enqueue('clean', z.id));
    if (day >= 1320 || day < 360) if (day % 120 === 0) live.forEach((z) => enqueue('patrol', z.id));
    if (day === 1080 && m > header.t + 60) { // later nights get their own leaks
      for (let k = 0, c = 1 + Math.floor(rand() * 2); k < c; k++) leaks.push({ i: own ? some(spot(Math.floor(rand() * live.length))) : at('ABCD'[Math.floor(rand() * 4)], 4 + Math.floor(rand() * 30), 1 + 3 * Math.floor(rand() * 3)), from: m + Math.floor(rand() * 600), gph: 0.5 + rand() * 2 });
    }
    for (const l of leaks) if (!l.fixed && m >= l.from) wet[l.i] += l.gph / 60 / GAL_PER_MM;
    if (rand() < 0.4) { const i = Math.floor(rand() * n); if (floor.rack[i]) wet[i] += 0.1 + rand() * 0.3; }
    for (let i = 0; i < n; i++) {
      if (wet[i] > 2.5 && !floor.drain[i]) {
        const to = neighbors(floor, i).filter((j) => !floor.wall[j] && wet[j] < wet[i]);
        const give = ((wet[i] - 2.5) * 0.8) / Math.max(1, to.length);
        for (const j of to) { wet[j] += give; wet[i] -= give; }
      }
      wet[i] = floor.drain[i] ? 1.6 : Math.max(0, wet[i] - 0.002);
      if (floor.zone[i]) bio[i] = Math.min(98, bio[i] + (0.25 + (wet[i] > 0.5 ? 1.8 : 0)) / 60);
    }
  }

  function visit(r, scrub) {
    const i = r.at, w = wet[i], soaked = w >= LIMITS.wetMm && !floor.drain[i], cleaned = scrub || soaked;
    const e = { rover: r.id, pass: r.job.pass, x: i % W, y: (i / W) | 0, wet: r2(w), tempF: r1(72 - Math.min(8, w * 2.5) + rand() * 0.6), rh: r1(Math.min(99, rh[i] + rand() * 2)), co2: Math.round(co2[i] + rand() * 30), bio: r1(bio[i]), cleaned };
    if (cleaned) {
      bio[i] *= 0.06 + rand() * 0.14; e.bioAfter = r1(bio[i]);
      const used = (RATES.galPer1000Sqft * CELL_SQFT) / 1000;
      r.clean = Math.max(0, r.clean - used); r.dirty += used * 0.95 + (floor.drain[i] ? 0 : w * GAL_PER_MM); wet[i] = Math.min(w, 0.05);
    }
    send('cell', e);
    if (soaked) enqueue('recheck', floor.zone[i], t + 35, i);
  }

  function pick(r) {
    const due = queue.filter((j) => j.due <= t);
    const order = { recheck: 0, clean: 1, patrol: 2 };
    due.sort((a, b) => order[a.kind] - order[b.kind] || r.home.includes(b.zone) - r.home.includes(a.zone) || a.due - b.due);
    // Leave full cleans to the home rover until it is clearly behind.
    const j = due.find((q) => r.home.includes(q.zone) || q.kind === 'recheck' || t - q.due > 90);
    if (!j) return;
    queue = queue.filter((q) => q !== j);
    const all = lanes(floor, j.zone, j.kind === 'patrol' ? 2 : 1);
    r.job = { ...j, pass: `P${++passNo}`, order: j.focus === null ? all : all.filter((i) => cheb(i, j.focus) <= 5) };
    r.k = 0;
    send('pass_start', { rover: r.id, pass: r.job.pass, zone: j.zone, kind: j.kind });
  }

  function goDock(r) { r.state = 'returning'; r.path = route(floor, r.at, r.dock) ?? []; report(r); }

  function drive(r) {
    if (r.state === 'docked') {
      r.battery = Math.min(100, r.battery + (100 * STEP) / RATES.chargeMin);
      if (r.wait > 0) { r.wait -= STEP; if (r.wait <= 0) { r.clean = tank; r.dirty = 0; send('dock', { rover: r.id, uvcSec: 120, hoclPpm: 80 }); report(r); } return; }
      if (r.low && r.battery < 85) return;
      r.low = false;
      if (!r.job) pick(r);
      if (r.job) { r.state = 'transit'; report(r); }
      return;
    }
    r.battery -= (100 * STEP) / RATES.batteryMin;
    const working = r.path.length === 0 && r.state !== 'returning';
    r.budget += STEP * (working ? (r.job.kind === 'patrol' ? RATES.patrolSqftMin : RATES.cleanSqftMin) / CELL_SQFT : RATES.transitCellsMin);
    while (r.budget >= 1) {
      r.budget--;
      if (r.path.length) {
        r.at = r.path.shift();
        if (r.state === 'returning' && !r.path.length) { r.state = 'docked'; r.wait = RATES.serviceMin; r.low = r.battery < 35; r.budget = 0; report(r); return; }
        continue;
      }
      if (r.k >= r.job.order.length) {
        send('pass_end', { rover: r.id, pass: r.job.pass, hoclPpm: 80, uvcDose: 20 });
        r.job = null; goDock(r); return;
      }
      if (r.clean < 0.01 || r.dirty > tank * 1.4 || r.battery < 18) { goDock(r); return; }
      const next = r.job.order[r.k];
      if (r.at !== next) {
        const p = route(floor, r.at, next);
        if (p === null) { r.k++; continue; }
        r.path = p;
        if (p.length > 1) { r.state = 'transit'; return; }
        r.at = r.path.shift();
      }
      if (r.state !== r.job.kind) { r.state = r.job.kind; report(r); }
      visit(r, r.job.kind !== 'patrol'); r.k++;
    }
  }

  sim.step = () => {
    sim.tick++; t = sim.tick * STEP;
    if (sim.tick % 10 === 0) physics();
    for (const r of rovers) { drive(r); if (sim.tick % 10 === 0) report(r); }
    emit({ type: 'tick', t: r1(t) });
  };
  // The crew fixed something: any real leak feeding this alert stops, and a rover goes to check.
  sim.repair = (alert) => {
    const cells = Object.keys(alert.members).map(Number);
    for (const l of leaks) if (l.from <= t && cells.some((i) => cheb(i, l.i) <= 4)) l.fixed = true;
    if (alert.kind === 'water') { const mid = cells[cells.length >> 1]; enqueue('recheck', alert.zone, t + 2, mid); enqueue('recheck', alert.zone, t + 45, mid); }
    else for (const i of floor.byId[alert.zone].cells) { rh[i] = Math.min(rh[i], 76); co2[i] = Math.min(co2[i], 950); }
  };
  rovers.forEach(report);
  return sim;
}
