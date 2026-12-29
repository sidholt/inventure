// Demo floor plan on a 2.5 ft grid, plus the rack-clearance rule and path finding.
export const W = 80, H = 40, CELL_FT = 2.5, CELL_SQFT = CELL_FT ** 2;
export const GAL_PER_MM = 0.1534; // one cell (0.5806 m2) under 1 mm of water, in US gallons
export const MARGIN_IN = 0.5;     // air gap needed between chassis top and rack beam

export const CHASSIS = {
  '7':   { id: '7',   heightIn: 7,   tankGal: 1.2 },
  '8.5': { id: '8.5', heightIn: 8.5, tankGal: 1.7 },
};

const RECTS = { A: [0, 0], B: [41, 0], C: [0, 23], D: [41, 23] };
export const ZW = 39, ZH = 17;
export const DEFAULT_ZONES = [
  { id: 'A', name: 'Vertical racks', clearanceIn: 8.5 },
  { id: 'B', name: 'NFT benches', clearanceIn: 18 },
  { id: 'C', name: 'Microgreen racks', clearanceIn: 7 },
  { id: 'D', name: 'Mushroom shelves', clearanceIn: 12 },
];
export const DOCKS = [[34, 20], [44, 20], [39, 19]];

export const fits = (clearanceIn, chassis) => clearanceIn >= chassis.heightIn + MARGIN_IN;
export const idx = (x, y) => y * W + x;

export function buildFloor({ zones = DEFAULT_ZONES, chassis = '7' } = {}) {
  const ch = CHASSIS[chassis];
  const n = W * H;
  const zone = new Array(n).fill(null), rack = new Uint8Array(n), drain = new Uint8Array(n);
  const wall = new Uint8Array(n), open = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    const door = (x >= 18 && x <= 20) || (x >= 59 && x <= 61);
    if ((y === 17 || y === 22) && !door) wall[i] = 1;
    if ((x === 39 || x === 40) && (y < 17 || y > 22)) wall[i] = 1;
    open[i] = wall[i] ? 0 : 1;
  }
  const out = zones.map((z) => {
    const [x0, y0] = RECTS[z.id], reach = fits(z.clearanceIn, ch), cells = [];
    for (let r = 0; r < ZH; r++) for (let c = 0; c < ZW; c++) {
      const i = idx(x0 + c, y0 + r);
      zone[i] = z.id;
      if (r < 15 && r % 3 !== 0 && c >= 2 && c < ZW - 2) { rack[i] = 1; if (!reach) open[i] = 0; }
      if (r === 9) drain[i] = 1;
      cells.push(i);
    }
    return { ...z, x0, y0, reach, cells, reachable: cells.filter((i) => open[i]) };
  });
  return { zones: out, byId: Object.fromEntries(out.map((z) => [z.id, z])), zone, rack, drain, wall, open, chassis: ch };
}

// Back-and-forth lanes over the reachable cells; every `stride`-th row.
export function lanes(floor, zoneId, stride = 1) {
  const z = floor.byId[zoneId], order = [];
  let flip = false;
  for (let r = 0; r < ZH; r += stride) {
    const row = [];
    for (let c = 0; c < ZW; c++) { const i = idx(z.x0 + c, z.y0 + r); if (floor.open[i]) row.push(i); }
    order.push(...(flip ? row.reverse() : row));
    flip = !flip;
  }
  return order;
}

export function neighbors(i) {
  const x = i % W, y = (i / W) | 0, o = [];
  if (x > 0) o.push(i - 1); if (x < W - 1) o.push(i + 1);
  if (y > 0) o.push(i - W); if (y < H - 1) o.push(i + W);
  return o;
}

// Shortest route between two cells (breadth first); excludes the start, includes the goal.
export function route(floor, from, to) {
  if (from === to) return [];
  const prev = new Int32Array(W * H).fill(-1), q = [from];
  prev[from] = from;
  for (let h = 0; h < q.length; h++) {
    for (const j of neighbors(q[h])) {
      if (prev[j] !== -1 || !floor.open[j]) continue;
      prev[j] = q[h];
      if (j === to) { const p = []; for (let k = to; k !== from; k = prev[k]) p.push(k); return p.reverse(); }
      q.push(j);
    }
  }
  return null;
}
