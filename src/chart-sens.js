// Tornado chart: how much the 25-year NPV moves when each input moves, one at a time.
const f1 = (n) => (Math.round(n * 10) / 10).toString();
const money = (v) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString()}`;

export function tornado(rows, baseNpv) {
  const W = 560, rowH = 34, m = { l: 150, r: 10, t: 22, b: 8 }, H = m.t + rows.length * rowH + m.b;
  const vals = rows.flatMap((r) => [r.lo, r.hi, baseNpv]);
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.28 || 1;
  const x = (v) => m.l + ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (W - m.l - m.r);
  let g = `<line class="zero" x1="${f1(x(baseNpv))}" x2="${f1(x(baseNpv))}" y1="${m.t - 6}" y2="${H - m.b}"/>`;
  g += `<text class="axis" x="${f1(x(baseNpv))}" y="12" text-anchor="middle">Base ${money(baseNpv)}</text>`;
  rows.forEach((r, i) => {
    const y = m.t + i * rowH, cy = y + rowH / 2;
    g += `<text class="t-label" x="${m.l - 10}" y="${f1(cy + 4)}" text-anchor="end">${r.label}</text>`;
    for (const [v, lab] of [[r.lo, r.loLabel], [r.hi, r.hiLabel]]) {
      const x0 = Math.min(x(baseNpv), x(v)), w = Math.abs(x(v) - x(baseNpv));
      g += `<rect class="${v >= baseNpv ? 'bar-gain' : 'bar-loss'}" x="${f1(x0)}" y="${f1(y + 6)}" width="${f1(w)}" height="${rowH - 12}"><title>${r.label} ${lab}: NPV ${money(v)}</title></rect>`;
      const right = v >= baseNpv;
      g += `<text class="axis" x="${f1(right ? x(v) + 5 : x(v) - 5)}" y="${f1(cy + 4)}" text-anchor="${right ? 'start' : 'end'}">${lab}</text>`;
    }
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sensitivity of net present value to each input">${g}</svg>`;
}
