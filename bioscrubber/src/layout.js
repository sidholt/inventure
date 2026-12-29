// Floor plans as data: rectangles in feet, snapped to the 2.5 ft grid the rovers map on.
export const CELL = 2.5, MAX_SIDE = 400, MAX_CELLS = 40000, MAX_ITEMS = 1000, MAX_DOCKS = 12;
export const KINDS = ['zones', 'racks', 'drains', 'walls', 'docks'];
export const ONE = { zones: 'zone', racks: 'rack', drains: 'drain', walls: 'wall', docks: 'dock' };
export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const snap = (v) => Math.round(v / CELL) * CELL;
export const blankLayout = (widthFt = 200, lengthFt = 100, name = 'My floor') => ({ v: 1, name, widthFt, lengthFt, zones: [], racks: [], drains: [], walls: [], docks: [] });

export const DEFAULT_ZONES = [
  { id: 'A', name: 'Vertical racks', clearanceIn: 8.5 },
  { id: 'B', name: 'NFT benches', clearanceIn: 18 },
  { id: 'C', name: 'Microgreen racks', clearanceIn: 7 },
  { id: 'D', name: 'Mushroom shelves', clearanceIn: 12 },
];
export function demoLayout(zones = DEFAULT_ZONES) {
  const l = blankLayout(200, 100, 'Demo farm'), r = (x, y, w, h) => ({ x: x * CELL, y: y * CELL, w: w * CELL, h: h * CELL });
  zones.forEach((z, k) => {
    const x = k % 2 ? 41 : 0, y = k > 1 ? 23 : 0;
    l.zones.push({ id: z.id, name: z.name, clearanceIn: z.clearanceIn, ...r(x, y, 39, 17) });
    for (let q = 1; q < 15; q += 3) l.racks.push(r(x + 2, y + q, 35, 2));
    l.drains.push(r(x, y + 9, 39, 1));
  });
  for (const y of [17, 22]) for (const [a, b] of [[0, 18], [21, 59], [62, 80]]) l.walls.push(r(a, y, b - a, 1));
  l.walls.push(r(39, 0, 2, 17), r(39, 23, 2, 17));
  l.docks.push({ x: 34 * CELL, y: 20 * CELL }, { x: 44 * CELL, y: 20 * CELL }, { x: 39 * CELL, y: 19 * CELL });
  return l;
}

// Rebuild a layout from untrusted JSON: known fields only, numbers finite and on the grid.
export function cleanLayout(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('This is not a floor layout.');
  const n = (v, what) => { if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e5) throw new Error(`${what} is missing or not a number.`); return v; };
  const text = (v, what, max) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`${what} needs a name of up to ${max} characters.`); return v.trim(); };
  const out = { v: 1, name: text(o.name, 'The floor', 60), widthFt: snap(n(o.widthFt, 'Floor width')), lengthFt: snap(n(o.lengthFt, 'Floor length')) };
  for (const k of KINDS) {
    const list = o[k] ?? [];
    if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new Error(`The list of ${k} is not valid.`);
    out[k] = list.map((q, i) => {
      const what = `${ONE[k]} ${i + 1}`, p = { x: snap(n(q?.x, `x of ${what}`)), y: snap(n(q?.y, `y of ${what}`)) };
      if (k === 'docks') return p;
      p.w = Math.max(CELL, snap(n(q.w, `Width of ${what}`))); p.h = Math.max(CELL, snap(n(q.h, `Length of ${what}`)));
      if (k !== 'zones') return p;
      if (typeof q.id !== 'string' || !/^[A-Z]$/.test(q.id)) throw new Error(`Zone ${i + 1} needs a letter from A to Z.`);
      const c = n(q.clearanceIn, `Clearance of ${what}`);
      if (c < 0 || c > 200) throw new Error(`Clearance of ${what} must be 0 to 200 in.`);
      return { id: q.id, name: text(q.name, `Zone ${q.id}`, 60), clearanceIn: c, ...p };
    });
  }
  return out;
}

const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const within = (a, z) => a.x >= z.x && a.y >= z.y && a.x + (a.w ?? CELL) <= z.x + z.w && a.y + (a.h ?? CELL) <= z.y + z.h;

// Rules that need no grid. Grid rules (docks, reach) are in facility.js.
export function shapeErrors(l) {
  const e = [], W = l.widthFt / CELL, H = l.lengthFt / CELL;
  if (W < 4 || H < 4) e.push('The floor must be at least 10 ft on each side.');
  if (W > MAX_SIDE || H > MAX_SIDE || W * H > MAX_CELLS) e.push(`The floor is too big: up to ${MAX_SIDE * CELL} ft a side and ${(MAX_CELLS * CELL * CELL).toLocaleString('en-US')} sq ft. Split a larger site into several floors.`);
  if (!l.zones.length) e.push('Draw at least one zone.');
  if (!l.docks.length) e.push('Place at least one dock. Each dock gets one rover.');
  if (l.docks.length > MAX_DOCKS) e.push(`Use at most ${MAX_DOCKS} docks.`);
  const all = { x: 0, y: 0, w: l.widthFt, h: l.lengthFt };
  for (const k of KINDS) { const c = l[k].filter((q) => !within(q, all)).length; if (c) e.push(`${c} ${c === 1 ? ONE[k] : k} ${c === 1 ? 'reaches' : 'reach'} outside the floor.`); }
  l.zones.forEach((a, i) => l.zones.slice(i + 1).forEach((b) => {
    if (a.id === b.id) e.push(`Two zones are both called ${a.id}.`); else if (hit(a, b)) e.push(`Zones ${a.id} and ${b.id} overlap.`);
  }));
  if (new Set(l.docks.map((d) => `${d.x},${d.y}`)).size < l.docks.length) e.push('Two docks are in the same spot.');
  return e;
}
