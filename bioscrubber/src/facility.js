// The grid a floor layout turns into, plus the rack-clearance rule and path finding.
import { CELL, demoLayout, shapeErrors } from './layout.js';
export { DEFAULT_ZONES } from './layout.js';

export const CELL_SQFT = CELL ** 2;
export const GAL_PER_MM = 0.1534; // one cell (0.5806 m2) under 1 mm of water, in US gallons
export const MARGIN_IN = 0.5;     // air gap needed between chassis top and rack beam
export const CHASSIS = {
  '7':   { id: '7',   heightIn: 7,   tankGal: 1.2 },
  '8.5': { id: '8.5', heightIn: 8.5, tankGal: 1.7 },
};
export const fits = (clearanceIn, chassis) => clearanceIn >= chassis.heightIn + MARGIN_IN;

export function buildFloor({ layout, zones, chassis = '7' } = {}) {
  const l = layout ?? demoLayout(zones), ch = CHASSIS[chassis];
  const W = Math.round(l.widthFt / CELL), H = Math.round(l.lengthFt / CELL), n = W * H;
  const zone = new Array(n).fill(null), rack = new Uint8Array(n), drain = new Uint8Array(n), wall = new Uint8Array(n), open = new Uint8Array(n);
  const idx = (x, y) => y * W + x;
  const box = (q) => ({ x0: Math.round(q.x / CELL), y0: Math.round(q.y / CELL), w: Math.round((q.w ?? CELL) / CELL), h: Math.round((q.h ?? CELL) / CELL) });
  const each = (q, f) => {
    const b = box(q);
    for (let y = Math.max(0, b.y0); y < Math.min(H, b.y0 + b.h); y++) for (let x = Math.max(0, b.x0); x < Math.min(W, b.x0 + b.w); x++) f(idx(x, y));
  };
  for (const q of l.walls) each(q, (i) => { wall[i] = 1; });
  for (const q of l.racks) each(q, (i) => { if (!wall[i]) rack[i] = 1; });
  for (const q of l.drains) each(q, (i) => { if (!wall[i]) drain[i] = 1; });
  const reach = {};
  for (const z of l.zones) { reach[z.id] = fits(z.clearanceIn, ch); each(z, (i) => { if (!wall[i]) zone[i] = z.id; }); }
  // A rack drawn outside every zone has no known clearance, so rovers go around it.
  for (let i = 0; i < n; i++) open[i] = wall[i] || (rack[i] && !reach[zone[i]]) ? 0 : 1;
  const floor = { layout: l, W, H, n, idx, zone, rack, drain, wall, open, chassis: ch,
    dist: (a, b) => Math.max(Math.abs((a % W) - (b % W)), Math.abs(((a / W) | 0) - ((b / W) | 0))) };
  floor.docks = l.docks.map((d) => { const b = box(d); return idx(b.x0, b.y0); });
  // Only floor a rover can actually drive to from a dock counts as reachable.
  const linked = floor.linked = new Uint8Array(n), q = floor.docks.slice(0, 1).filter((i) => open[i]);
  q.forEach((i) => { linked[i] = 1; });
  for (let h = 0; h < q.length; h++) for (const j of neighbors(floor, q[h])) if (open[j] && !linked[j]) { linked[j] = 1; q.push(j); }
  floor.zones = l.zones.map((z) => {
    const cells = []; each(z, (i) => { if (zone[i] === z.id) cells.push(i); });
    return { ...z, ...box(z), reach: reach[z.id], cells, reachable: cells.filter((i) => linked[i]) };
  });
  floor.byId = Object.fromEntries(floor.zones.map((z) => [z.id, z]));
  return floor;
}

// Everything wrong with a layout. Errors stop it being used; warnings do not.
export function checkLayout(layout, chassis = '7') {
  const errors = shapeErrors(layout), warnings = [];
  if (errors.length) return { errors, warnings, floor: null };
  const f = buildFloor({ layout, chassis });
  f.docks.forEach((i, k) => {
    if (!f.open[i]) errors.push(`Dock ${k + 1} is inside a wall or under a rack the rover cannot fit.`);
    else if (!f.linked[i] && f.open[f.docks[0]]) errors.push(`Dock ${k + 1} has no way through to dock 1.`);
  });
  if (!errors.length && f.zones.every((z) => !z.reachable.length)) errors.push('No zone can be reached from the docks. Leave gaps in the walls for doors.');
  if (!errors.length) for (const z of f.zones) {
    if (!z.reachable.length) warnings.push(`Zone ${z.id} cannot be reached from the docks. Leave a gap in the wall for its door.`);
    else if (!z.reach && z.cells.some((i) => f.rack[i])) warnings.push(`Zone ${z.id} racks at ${z.clearanceIn} in are too low for the ${f.chassis.id} in body, so only its aisles are cleaned.`);
  }
  if (f.rack.some((v, i) => v && !f.zone[i])) warnings.push('Some racks are outside every zone. Rovers will drive around them.');
  return { errors, warnings, floor: f };
}

// Back-and-forth lanes over the reachable cells; every `stride`-th row.
export function lanes(floor, zoneId, stride = 1) {
  const z = floor.byId[zoneId], order = [];
  let flip = false;
  for (let r = 0; r < z.h; r += stride) {
    const row = [];
    for (let c = 0; c < z.w; c++) { const i = floor.idx(z.x0 + c, z.y0 + r); if (floor.linked[i]) row.push(i); }
    order.push(...(flip ? row.reverse() : row));
    flip = !flip;
  }
  return order;
}

export function neighbors({ W, H }, i) {
  const x = i % W, y = (i / W) | 0, o = [];
  if (x > 0) o.push(i - 1); if (x < W - 1) o.push(i + 1);
  if (y > 0) o.push(i - W); if (y < H - 1) o.push(i + W);
  return o;
}

// Shortest route between two cells (breadth first); excludes the start, includes the goal.
export function route(floor, from, to) {
  if (from === to) return [];
  const prev = new Int32Array(floor.n).fill(-1), q = [from];
  prev[from] = from;
  for (let h = 0; h < q.length; h++) {
    for (const j of neighbors(floor, q[h])) {
      if (prev[j] !== -1 || !floor.open[j]) continue;
      prev[j] = q[h];
      if (j === to) { const p = []; for (let k = to; k !== from; k = prev[k]) p.push(k); return p.reverse(); }
      q.push(j);
    }
  }
  return null;
}
