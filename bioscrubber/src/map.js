// The floor map: a camera over the grid (drag, pinch, wheel, keys), drawn on one canvas.
import { CELL } from './layout.js';

export const LAYERS = {
  water: { key: 'wet', lo: 0.3, hi: 4, unit: 'mm', name: 'Water', ends: ['Dry', '4 mm'], hue: [['#58a6f5', '#0a4fae'], ['#2f7bd0', '#b9dcff']] },
  bio: { key: 'bio', lo: 0, hi: 80, unit: '', name: 'Biofilm', ends: ['Clean', '80'], hue: [['#a3cf6b', '#2f5f10'], ['#4c7a24', '#d3f2a4']] },
  rh: { key: 'rh', lo: 68, hi: 95, unit: '%', name: 'Humidity', ends: ['68%', '95%'], hue: [['#9fb0f5', '#3b3aa8'], ['#4f55b8', '#d5dbff']] },
  co2: { key: 'co2', lo: 800, hi: 1700, unit: 'ppm', name: 'CO₂', ends: ['800', '1,700 ppm'], hue: [['#f3b27a', '#9a3d06'], ['#a3541a', '#ffd9b5']] },
};
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
export function shade(layer, v, dark) { // [r, g, b, a], see-through at the low end
  const f = Math.max(0, Math.min(1, (v - layer.lo) / (layer.hi - layer.lo))), [a, b] = layer.hue[dark ? 1 : 0].map(hex);
  return [...a.map((q, k) => Math.round(q + (b[k] - q) * f)), Math.round(255 * Math.min(1, f * 2.2))];
}
const FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif';
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function createMap(cv, api) {
  const g = cv.getContext('2d'), heat = document.createElement('canvas');
  const cam = { x: 0, y: 0, u: 1 }, goal = { x: 0, y: 0, u: 1 }, rovers = {};
  let pad = { l: 0, r: 0, t: 0, b: 0 }, C = {}, dark = false, w = 0, h = 0, home = true, stale = true, moved = true, fitU = 1, floor = null;
  const mid = () => [pad.l + (w - pad.l - pad.r) / 2, pad.t + (h - pad.t - pad.b) / 2];
  const toScreen = (x, y) => { const [a, b] = mid(); return [a + (x - cam.x) * cam.u, b + (y - cam.y) * cam.u]; };
  const toMap = (sx, sy, c = cam) => { const [a, b] = mid(); return [c.x + (sx - a) / c.u, c.y + (sy - b) / c.u]; };
  const clamp = () => { goal.u = Math.max(fitU * 0.7, Math.min(48, goal.u)); goal.x = Math.max(0, Math.min(floor.W, goal.x)); goal.y = Math.max(0, Math.min(floor.H, goal.y)); };
  const snap = () => { Object.assign(cam, goal); moved = true; };

  function colors() {
    const el = document.createElement('i'), p = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); document.body.append(el);
    for (const k of ['ground', 'floor', 'zone', 'rack', 'wall', 'safety', 'ink', 'bg', 'mute', 'crit', 'oncrit', 'tint', 'midc']) { el.style.color = `var(--${k})`; C[k] = getComputedStyle(el).color; }
    p.fillStyle = C.bg; p.fillRect(0, 0, 1, 1); dark = p.getImageData(0, 0, 1, 1).data[0] < 128; el.remove(); stale = true;
  }
  function size() {
    const nw = cv.clientWidth, nh = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1);
    if (!nw || !nh) return false;
    if (cv.width !== Math.round(nw * d) || cv.height !== Math.round(nh * d)) { w = nw; h = nh; cv.width = Math.round(w * d); cv.height = Math.round(h * d); moved = true; if (home) fit(true); }
    return true;
  }
  function fit(now) {
    if (!floor || !w) return;
    fitU = Math.max(0.5, Math.min((w - pad.l - pad.r - 44) / floor.W, (h - pad.t - pad.b - 28) / floor.H));
    Object.assign(goal, { x: floor.W / 2, y: floor.H / 2, u: fitU }); home = true; if (now) snap();
  }
  function zoomAt(f, sx, sy) { const [mx, my] = toMap(sx, sy, goal), [a, b] = mid(); home = false; goal.u = Math.max(fitU * 0.7, Math.min(48, goal.u * f)); goal.x = mx - (sx - a) / goal.u; goal.y = my - (sy - b) / goal.u; clamp(); }
  function flyTo(alert) {
    const m = Object.keys(alert.members).map(Number), xs = m.map((i) => i % floor.W), ys = m.map((i) => (i / floor.W) | 0);
    home = false; Object.assign(goal, { x: (Math.min(...xs) + Math.max(...xs) + 1) / 2, y: (Math.min(...ys) + Math.max(...ys) + 1) / 2, u: Math.max(fitU * 1.2, Math.min(30, Math.min(w - pad.l - pad.r, h - pad.t - pad.b) / 20)) }); clamp();
  }

  function paintHeat() {
    const S = api.state(), L = LAYERS[api.layer()], d = S.cells[L.key], { W, H, n } = floor;
    if (heat.width !== W || heat.height !== H) { heat.width = W; heat.height = H; }
    const x = heat.getContext('2d'), pic = x.createImageData(W, H);
    for (let i = 0; i < n; i++) if (d[i] >= L.lo && !floor.wall[i] && !(L.key === 'wet' && floor.drain[i])) pic.data.set(shade(L, d[i], dark), i * 4);
    x.putImageData(pic, 0, 0); stale = false;
  }
  const box = (q, inset = 0) => { const [x, y] = toScreen(q.x / CELL, q.y / CELL); return [x + inset, y + inset, Math.max(0.5, q.w / CELL * cam.u - inset * 2), Math.max(0.5, q.h / CELL * cam.u - inset * 2)]; };
  const pin = (a) => { const m = Object.keys(a.members).map(Number), xs = m.map((i) => i % floor.W), ys = m.map((i) => (i / floor.W) | 0), x0 = Math.min(...xs), x1 = Math.max(...xs) + 1, y0 = Math.min(...ys), y1 = Math.max(...ys) + 1; return { x0, x1, y0, y1, at: toScreen((x0 + x1) / 2, (y0 + y1) / 2) }; };

  function draw(now) {
    const S = api.state(), l = floor.layout, u = cam.u, round = Math.min(10, u * 0.6);
    if (stale) paintHeat();
    const d = cv.width / w; g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = C.ground; g.fillRect(0, 0, w, h);
    const whole = [...toScreen(0, 0), floor.W * u, floor.H * u];
    g.fillStyle = C.floor; g.beginPath(); g.roundRect(...whole, round); g.fill();
    g.fillStyle = C.zone; g.beginPath(); for (const z of l.zones) g.roundRect(...box(z, Math.min(2, u * 0.15)), round); g.fill();
    g.fillStyle = C.rack; g.beginPath(); for (const r of l.racks) g.roundRect(...box(r), Math.min(5, u * 0.35)); g.fill();
    for (const z of floor.zones) if (!z.reach) { // racks too low to enter are hatched
      g.save(); g.beginPath(); for (const r of l.racks) if (r.x >= z.x && r.y >= z.y && r.x < z.x + z.w * CELL && r.y < z.y + z.h * CELL) g.rect(...box(r)); g.clip();
      const [x, y] = toScreen(z.x0, z.y0), zw = z.w * u, zh = z.h * u; g.strokeStyle = C.safety; g.lineWidth = 1; g.beginPath(); for (let k = -zh; k < zw; k += 8) { g.moveTo(x + k, y + zh); g.lineTo(x + k + zh, y); } g.stroke(); g.restore();
    }
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(heat, ...whole);
    g.strokeStyle = C.safety; g.lineWidth = Math.max(1, Math.min(2, u * 0.15)); g.setLineDash([2, 5]); g.lineCap = 'round'; g.beginPath();
    for (const q of l.drains) { const [x, y, a, b] = box(q); if (a >= b) { g.moveTo(x, y + b / 2); g.lineTo(x + a, y + b / 2); } else { g.moveTo(x + a / 2, y); g.lineTo(x + a / 2, y + b); } } g.stroke(); g.setLineDash([]);
    g.fillStyle = C.wall; for (const q of l.walls) g.fillRect(...box(q));
    g.fillStyle = C.bg; g.strokeStyle = C.mute; g.lineWidth = 1.5; for (const q of l.docks) { const [x, y] = toScreen(q.x / CELL + 0.5, q.y / CELL + 0.5), s = Math.max(15, Math.min(34, u * 2.2)); g.beginPath(); g.roundRect(x - s / 2, y - s / 2, s, s, s / 4); g.fill(); g.stroke(); }

    g.textBaseline = 'middle'; g.textAlign = 'start'; g.lineJoin = 'round';
    for (const z of floor.zones) {
      const [x, y] = toScreen(z.x0, z.y0), sz = u > 7 ? 14 : 12; g.font = `600 ${sz}px ${FONT}`; let t = z.name; if (g.measureText(t).width + 16 > z.w * u) t = z.id;
      g.lineWidth = 4; g.strokeStyle = C.zone; g.fillStyle = C.ink; g.strokeText(t, x + 9, y + sz * 0.95); g.fillText(t, x + 9, y + sz * 0.95);
    }
    const chosen = api.selected();
    for (const a of api.alerts()) {
      const p = pin(a), hot = a.kind === 'water', [cx, cy] = p.at, c = hot ? C.crit : C.ink, on = chosen === a.id;
      const [ax, ay] = toScreen(p.x0 - 0.5, p.y0 - 0.5); g.fillStyle = c; g.globalAlpha = hot ? 0.05 : 0.1; g.beginPath(); g.roundRect(ax, ay, (p.x1 - p.x0 + 1) * u, (p.y1 - p.y0 + 1) * u, Math.min(14, u)); g.fill(); g.globalAlpha = on ? 1 : 0.55; g.strokeStyle = c; g.lineWidth = on ? 2.5 : 1.5; g.stroke();
      if (hot && a.status === 'open' && !calm.matches) { const f = (now % 2200) / 2200; g.globalAlpha = 0.35 * (1 - f); g.beginPath(); g.arc(cx, cy, 13 + 20 * f, 0, 7); g.fill(); }
      g.globalAlpha = 1; const s = on ? 1.25 : 1; g.beginPath(); g.arc(cx, cy, 14 * s, 0, 7); g.fillStyle = C.bg; g.fill(); g.beginPath(); g.arc(cx, cy, 12 * s, 0, 7); g.fillStyle = c; g.fill();
      g.save(); g.translate(cx, cy); g.scale(s, s); g.fillStyle = g.strokeStyle = hot ? C.oncrit : C.bg;
      if (hot) { g.beginPath(); g.moveTo(0, -7); g.bezierCurveTo(3, -3, 5, -0.5, 5, 2); g.arc(0, 2, 5, 0, Math.PI); g.bezierCurveTo(-5, -0.5, -3, -3, 0, -7); g.fill(); }
      else { g.lineWidth = 1.8; for (const y of [-3.5, 0, 3.5]) { g.beginPath(); g.moveTo(-5.5, y); g.bezierCurveTo(-2, y - 2.5, 2, y + 2.5, 5.5, y); g.stroke(); } }
      g.restore();
    }
    for (const [id, r] of Object.entries(rovers)) {
      const [x, y] = toScreen(r.x + 0.5, r.y + 0.5), s = Math.max(22, Math.min(40, u * 2.2));
      g.save(); g.shadowColor = '#0006'; g.shadowBlur = 8; g.shadowOffsetY = 2; g.fillStyle = C.bg; g.beginPath(); g.roundRect(x - s / 2 - 2, y - s / 2 - 2, s + 4, s + 4, s * 0.32); g.fill(); g.restore();
      g.fillStyle = C.tint; g.beginPath(); g.roundRect(x - s / 2, y - s / 2, s, s, s * 0.27); g.fill(); g.fillStyle = C.bg; g.font = `700 ${Math.max(11, s * 0.42)}px ${FONT}`; g.textAlign = 'center'; g.fillText(id.slice(0, 3), x, y + 0.5);
    }
  }

  // ---------- gestures ----------
  const fingers = new Map(); let last = null, vel = [0, 0], start = null, tapAt = 0;
  const spot = (e) => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const grip = () => { const p = [...fingers.values()], c = p.reduce((q, v) => [q[0] + v[0] / p.length, q[1] + v[1] / p.length], [0, 0]); return { c, d: p.length > 1 ? Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) : 0, t: performance.now() }; };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button) return; cv.setPointerCapture(e.pointerId); fingers.set(e.pointerId, spot(e)); Object.assign(goal, cam); last = grip(); vel = [0, 0]; api.tip(null);
    start = fingers.size === 1 ? { p: spot(e), t: last.t } : null;
  });
  cv.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) { if (e.pointerType === 'mouse') probe(spot(e)); return; }
    fingers.set(e.pointerId, spot(e)); const q = grip(), dx = q.c[0] - last.c[0], dy = q.c[1] - last.c[1], dt = Math.max(1, q.t - last.t);
    if (start && Math.hypot(q.c[0] - start.p[0], q.c[1] - start.p[1]) > 6) start = null;
    if (start) return;
    home = false; goal.x -= dx / goal.u; goal.y -= dy / goal.u; if (q.d && last.d) zoomAt(q.d / last.d, ...q.c); clamp(); snap();
    vel = [0.7 * vel[0] + 0.3 * dx / dt, 0.7 * vel[1] + 0.3 * dy / dt]; last = q;
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) { last = grip(); start = null; return; }
    const now = performance.now();
    if (start && e.type === 'pointerup') {
      const [x, y] = start.p; start = null;
      const hit = api.alerts().find((a) => { const [cx, cy] = pin(a).at; return Math.hypot(cx - x, cy - y) < 22; });
      if (hit) { api.pick(hit.id); return; }
      if (now - tapAt < 320) { zoomAt(2, x, y); tapAt = 0; api.tip(null); return; }
      tapAt = now; probe([x, y]);
    } else if (now - last.t < 60 && !calm.matches) { goal.x -= vel[0] * 170 / goal.u; goal.y -= vel[1] * 170 / goal.u; clamp(); }
  };
  cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift); cv.addEventListener('pointerleave', () => api.tip(null));
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); api.tip(null);
    // A wheel notch or a pinch zooms; a two-finger trackpad swipe pans.
    if (e.ctrlKey || e.deltaMode || (!e.deltaX && Math.abs(e.deltaY) >= 100)) zoomAt(Math.exp(-Math.max(-120, Math.min(120, e.deltaMode ? e.deltaY * 30 : e.deltaY)) * (e.ctrlKey ? 0.012 : 0.0022)), ...spot(e));
    else { home = false; goal.x += e.deltaX / goal.u; goal.y += e.deltaY / goal.u; clamp(); }
  }, { passive: false });
  cv.addEventListener('keydown', (e) => {
    const s = 80 / goal.u, k = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
    if (k) { home = false; goal.x += k[0]; goal.y += k[1]; clamp(); } else if (e.key === '+' || e.key === '=') zoomAt(1.5, ...mid()); else if (e.key === '-') zoomAt(1 / 1.5, ...mid()); else if (e.key === '0') fit(); else return;
    e.preventDefault();
  });
  function probe([sx, sy]) { const [x, y] = toMap(sx, sy).map(Math.floor); api.tip(x < 0 || y < 0 || x >= floor.W || y >= floor.H ? null : { i: floor.idx(x, y), sx, sy, w, h }); }

  colors();
  return {
    colors, fit, flyTo, dark: () => dark, zoom: (f) => zoomAt(f, ...mid()), dirty() { stale = moved = true; },
    inset(p) { pad = p; if (home) fit(); moved = true; },
    reset() { floor = api.state().floor; for (const k in rovers) delete rovers[k]; stale = true; if (size()) fit(true); },
    frame(now, dt) {
      if (!size()) return;
      const k = calm.matches ? 1 : 1 - Math.exp(-dt * 8), far = Math.abs(goal.x - cam.x) + Math.abs(goal.y - cam.y) > 0.002 || Math.abs(goal.u / cam.u - 1) > 0.0005;
      if (far) { cam.x += (goal.x - cam.x) * k; cam.y += (goal.y - cam.y) * k; cam.u *= (goal.u / cam.u) ** k; }
      let roll = false; const rk = calm.matches ? 1 : 1 - Math.exp(-dt * 10);
      for (const r of api.rovers()) { const p = (rovers[r.id] ??= { x: r.x, y: r.y }), dx = r.x - p.x, dy = r.y - p.y; if (Math.abs(dx) + Math.abs(dy) > 0.01) { p.x += dx * rk; p.y += dy * rk; roll = true; } }
      const pulse = !calm.matches && api.alerts().some((a) => a.kind === 'water' && a.status === 'open');
      if (far || roll || pulse || stale || moved) { moved = false; draw(now); }
    },
  };
}
