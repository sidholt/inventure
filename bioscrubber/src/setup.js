// Map setup: trace a floor plan image into zones, racks, drains, walls and docks.
import { CELL, KINDS, ONE, LETTERS, blankLayout, demoLayout, cleanLayout, within } from './layout.js';
import { checkLayout } from './facility.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const copyOf = (v) => JSON.parse(JSON.stringify(v));
const KEY = 'underbench.setup.v1', SNAP = (v) => Math.round(v / CELL) * CELL;
const HINT = {
  select: 'Tap an item to select it. Drag to move it, or drag its corner to resize. Moving a zone takes its racks along.',
  zones: 'Drag a box around each growing area. Zones cannot overlap.',
  racks: 'Drag along one rack or bench, then use Repeat to fill the row.',
  drains: 'Drag along floor drains and trenches. Water there never raises an alert.',
  walls: 'Drag along each wall and leave a gap at every door.',
  docks: 'Tap where each dock goes. Each dock gets one rover.',
  scale: 'Drag along something you know the length of, such as a wall or a printed scale bar.',
};

export function initSetup({ current, copy, onUse }) {
  // st is what undo restores; the picture itself is kept apart because it is large.
  let st = { layout: demoLayout(), imgW: 0 }, img = null, tool = 'select', sel = null, drag = null, ruler = null, saved = false;
  const past = [], future = [];
  const load = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY)); if (!v) return;
      const layout = cleanLayout(v.layout), pic = v.img;
      st = { layout, imgW: 0 };
      if (pic && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(pic.src) && pic.ratio > 0 && v.imgW > 0) { img = { src: pic.src, ratio: +pic.ratio }; st.imgW = +v.imgW; }
    } catch { /* unreadable draft: keep the example */ }
  };
  const save = () => {
    const put = (o) => localStorage.setItem(KEY, JSON.stringify(o));
    try { put({ ...st, img }); saved = true; } catch { try { put({ layout: st.layout }); } catch { /* storage off */ } saved = false; }
  };
  const say = (t) => { $('setupmsg').textContent = t; };
  function edit(f) { past.push(copyOf(st)); if (past.length > 100) past.shift(); future.length = 0; f(st.layout); save(); draw(); }
  function travel(from, to) { if (!from.length) return; to.push(copyOf(st)); st = from.pop(); sel = null; save(); draw(); }
  const item = () => (sel && st.layout[sel.k][sel.i]) || null;
  // A zone carries everything drawn inside it.
  const family = (s) => {
    const out = [s], z = st.layout.zones[s.i];
    if (s.k === 'zones') for (const k of KINDS.slice(1)) st.layout[k].forEach((q, i) => { if (within(q, z)) out.push({ k, i }); });
    return out;
  };
  const letter = () => [...LETTERS].find((c) => !st.layout.zones.some((z) => z.id === c));

  function add(k, r) {
    if (k === 'docks') { edit((l) => { l.docks.push({ x: r.x, y: r.y }); sel = { k, i: l.docks.length - 1 }; }); return; }
    if (k === 'zones') { const id = letter(); if (!id) { say('A floor can have up to 26 zones.'); return; } r = { id, name: `Zone ${id}`, clearanceIn: 12, ...r }; }
    edit((l) => { l[k].push(r); sel = { k, i: l[k].length - 1 }; });
    if (k === 'zones') { $('i-name')?.focus({ preventScroll: true }); $('i-name')?.select(); }
  }
  function remove() { const s = sel; if (!item()) return; sel = null; edit((l) => { l[s.k].splice(s.i, 1); }); }
  function shift(list, from, dx, dy) { list.forEach((s, n) => { st.layout[s.k][s.i].x = from[n].x + dx; st.layout[s.k][s.i].y = from[n].y + dy; }); }
  function repeat(count, gap, down) {
    const s = sel, a = copyOf(item()), group = family(s).map((q) => ({ k: q.k, v: copyOf(st.layout[q.k][q.i]) }));
    const step = SNAP((down ? a.h ?? CELL : a.w ?? CELL) + gap); let made = 0;
    edit((l) => {
      for (let n = 1; n <= count; n++) {
        const dx = down ? 0 : step * n, dy = down ? step * n : 0;
        if (!within({ ...a, x: a.x + dx, y: a.y + dy }, { x: 0, y: 0, w: l.widthFt, h: l.lengthFt })) break;
        const id = s.k === 'zones' ? letter() : null; if (s.k === 'zones' && !id) break;
        for (const g of group) l[g.k].push({ ...g.v, x: g.v.x + dx, y: g.v.y + dy, ...(g.k === 'zones' ? { id, name: `Zone ${id}` } : {}) });
        made++;
      }
    });
    say(made < count ? `Added ${made} of ${count}: the rest would not fit on the floor.` : `Added ${made}.`);
  }
  function rescale(feet) {
    const f = feet / ruler.len; ruler = null; tool = 'select';
    edit((l) => {
      if (st.imgW) st.imgW *= f;
      l.widthFt = Math.max(CELL, st.imgW ? Math.ceil(st.imgW / CELL - 0.2) * CELL : SNAP(l.widthFt * f));
      l.lengthFt = Math.max(CELL, st.imgW ? Math.ceil(st.imgW * img.ratio / CELL - 0.2) * CELL : SNAP(l.lengthFt * f));
      for (const k of KINDS) for (const q of l[k]) { q.x = SNAP(q.x * f); q.y = SNAP(q.y * f); if (k !== 'docks') { q.w = Math.max(CELL, SNAP(q.w * f)); q.h = Math.max(CELL, SNAP(q.h * f)); } }
    });
    say(`Scale set. The floor is ${st.layout.widthFt} by ${st.layout.lengthFt} ft.`);
  }

  // ---------- drawing ----------
  const STYLE = { zones: 'zone', racks: 'rackr', drains: 'drainr', walls: 'wallr' };
  const rect = (q, cls, attrs = '') => `<rect class="${cls}" x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" ${attrs}/>`;
  let px = 1; // feet per screen pixel
  function paint() {
    const l = st.layout, svg = $('plan'), room = $('planwrap').clientWidth; if (!room) return;
    const w = Math.min(room, Math.max(320, innerHeight * 0.68) * l.widthFt / l.lengthFt); px = l.widthFt / w;
    svg.setAttribute('viewBox', `0 0 ${l.widthFt} ${l.lengthFt}`); svg.style.width = `${w}px`; svg.style.height = `${w * l.lengthFt / l.widthFt}px`; svg.dataset.tool = tool;
    let h = img && st.imgW ? `<image href="${img.src}" x="0" y="0" width="${st.imgW}" height="${st.imgW * img.ratio}" preserveAspectRatio="none" opacity="${$('imgon').checked ? 0.75 : 0}"/>` : '';
    for (const k of ['zones', 'racks', 'drains', 'walls']) l[k].forEach((q, i) => { h += rect(q, STYLE[k] + (sel?.k === k && sel.i === i ? ' on' : ''), `data-k="${k}" data-i="${i}"`); });
    for (const z of l.zones) h += `<text class="ztext" x="${z.x + 6 * px}" y="${z.y + 17 * px}" font-size="${15 * px}" stroke-width="${4 * px}">${esc(z.id)}  ${esc(z.name)}</text>`;
    const d = Math.max(CELL, 22 * px);
    l.docks.forEach((q, i) => { const cx = q.x + CELL / 2, cy = q.y + CELL / 2; h += `<g data-k="docks" data-i="${i}" class="dockr${sel?.k === 'docks' && sel.i === i ? ' on' : ''}"><rect x="${cx - d / 2}" y="${cy - d / 2}" width="${d}" height="${d}" rx="${d / 6}"/><text x="${cx}" y="${cy + 4.5 * px}" font-size="${12 * px}" text-anchor="middle">R${i + 1}</text></g>`; });
    const it = item();
    if (it?.w && tool === 'select') { const s = 14 * px; h += `<rect class="grip" data-grip="1" x="${it.x + it.w - s / 2}" y="${it.y + it.h - s / 2}" width="${s}" height="${s}"/>`; }
    if (drag?.box) h += rect(drag.box, 'ghost');
    const r = drag?.line ?? ruler; if (r) h += `<line class="ruler" x1="${r.x1}" y1="${r.y1}" x2="${r.x2}" y2="${r.y2}"/>`;
    svg.innerHTML = h;
  }
  const field = (id, label, v, extra = 'type="number" step="2.5" min="0"') => `<label>${label}<input id="i-${id}" data-f="${id}" ${extra} value="${esc(v)}"></label>`;
  function inspector() {
    const it = item(), l = st.layout;
    $('pick').innerHTML = '<option value="">Nothing selected</option>' + KINDS.map((k) => l[k].map((q, i) => `<option value="${k}:${i}" ${sel?.k === k && sel.i === i ? 'selected' : ''}>${k === 'zones' ? `Zone ${q.id}, ${esc(q.name)}` : `${ONE[k][0].toUpperCase()}${ONE[k].slice(1)} ${i + 1}`}</option>`).join('')).join('');
    $('inspect').innerHTML = !it ? '' : `<fieldset class="fields">${sel.k === 'zones' ? field('name', 'Name', it.name, 'maxlength="60"') + field('clearanceIn', 'Rack clearance, in', it.clearanceIn, 'type="number" step="0.25" min="0" max="200"') : ''}
      ${field('x', 'From left, ft', it.x)}${field('y', 'From top, ft', it.y)}${it.w ? field('w', 'Width, ft', it.w) + field('h', 'Length, ft', it.h) : ''}</fieldset>
      <button id="del">Delete</button>
      <fieldset class="fields" style="margin-top:24px"><legend>Repeat${sel.k === 'zones' ? ' with its racks' : ''}</legend><label>Copies<input id="rn" type="number" min="1" max="100" value="1"></label><label>Gap, ft<input id="rg" type="number" min="0" step="2.5" value="${sel.k === 'racks' ? 5 : 0}"></label>
      <label>Direction<select id="rd"><option value="d">Down</option><option value="a">Across</option></select></label><button id="rgo" class="full">Add copies</button></fieldset>`;
    if (it?.w && it.h > it.w) $('rd').value = 'a';
  }
  function report() {
    const c = checkLayout(st.layout, $('body').value);
    $('checks').innerHTML = [...c.errors.map((t) => `<li class="hot">${esc(t)}</li>`), ...c.warnings.map((t) => `<li>${esc(t)}</li>`)].join('')
      + (c.errors.length ? '' : c.floor.zones.map((z) => `<li class="okc">Zone ${esc(z.id)}: ${Math.round(z.reachable.length * CELL * CELL).toLocaleString('en-US')} of ${Math.round(z.cells.length * CELL * CELL).toLocaleString('en-US')} sq ft reachable</li>`).join(''));
    $('usefloor').disabled = c.errors.length > 0;
  }
  function draw() {
    const l = st.layout; if (!item()) sel = null;
    document.querySelectorAll('#tools button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === tool));
    $('hint').textContent = HINT[tool]; $('undo').disabled = !past.length; $('redo').disabled = !future.length;
    for (const [id, v] of [['fname', l.name], ['fw', l.widthFt], ['fh', l.lengthFt]]) if (document.activeElement !== $(id)) $(id).value = v;
    $('imgbox').hidden = !img; $('scaleform').hidden = !ruler;
    paint(); inspector(); report();
  }

  // ---------- pointer ----------
  const svg = $('plan');
  const at = (e) => { const b = svg.getBoundingClientRect(), l = st.layout, c = (v, m) => Math.max(0, Math.min(m, v)); return { x: c((e.clientX - b.left) / b.width * l.widthFt, l.widthFt), y: c((e.clientY - b.top) / b.height * l.lengthFt, l.lengthFt) }; };
  // Edges go to the nearest grid line; a drag thinner than a cell takes the cell it started in.
  const span = (a, b) => {
    const side = (p, q, max) => { const lo = SNAP(Math.min(p, q)), hi = Math.min(max, SNAP(Math.max(p, q))); return hi > lo ? [lo, hi - lo] : [Math.min(Math.floor(p / CELL) * CELL, max - CELL), CELL]; };
    const [x, w] = side(a.x, b.x, st.layout.widthFt), [y, h] = side(a.y, b.y, st.layout.lengthFt); return { x, y, w, h };
  };
  svg.addEventListener('pointerdown', (e) => {
    if (e.button || drag) return;
    const p = at(e); svg.focus({ preventScroll: true });
    if (tool === 'select') {
      const g = e.target.closest('[data-grip]'), t = e.target.closest('[data-k]');
      if (!g && !t) { sel = null; draw(); return; }
      if (t && !g) sel = { k: t.dataset.k, i: +t.dataset.i };
      const list = g ? [sel] : family(sel);
      drag = { p, grip: Boolean(g), list, from: list.map((s) => copyOf(st.layout[s.k][s.i])), before: copyOf(st), moved: false };
    } else if (tool === 'docks') { const c = span(p, p); add('docks', c); return; }
    else drag = tool === 'scale' ? { p, line: { x1: p.x, y1: p.y, x2: p.x, y2: p.y } } : { p, box: span(p, p) };
    svg.setPointerCapture(e.pointerId); draw();
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = at(e), l = st.layout;
    if (drag.line) Object.assign(drag.line, { x2: p.x, y2: p.y });
    else if (drag.box) drag.box = span(drag.p, p);
    else {
      const a = drag.from[0], w = a.w ?? CELL, h = a.h ?? CELL, lim = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      let dx = SNAP(p.x - drag.p.x), dy = SNAP(p.y - drag.p.y);
      if (drag.grip) { const q = item(); q.w = lim(a.w + dx, CELL, l.widthFt - a.x); q.h = lim(a.h + dy, CELL, l.lengthFt - a.y); }
      else { dx = lim(dx, -a.x, Math.max(-a.x, l.widthFt - a.x - w)); dy = lim(dy, -a.y, Math.max(-a.y, l.lengthFt - a.y - h)); shift(drag.list, drag.from, dx, dy); }
      drag.moved ||= dx !== 0 || dy !== 0;
    }
    paint();
  });
  const drop = (ok) => {
    const d = drag; drag = null; if (!d) return;
    if (d.line) { const len = Math.hypot(d.line.x2 - d.line.x1, d.line.y2 - d.line.y1); ruler = ok && len > 6 * px ? { ...d.line, len } : null; draw(); if (ruler) $('known').focus({ preventScroll: true }); return; }
    if (d.box) { if (ok) add(tool, d.box); else draw(); return; }
    if (!ok) st = d.before;
    else if (d.moved) { past.push(d.before); future.length = 0; save(); }
    draw();
  };
  svg.addEventListener('pointerup', () => drop(true)); svg.addEventListener('pointercancel', () => drop(false));
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-CELL, 0], ArrowRight: [CELL, 0], ArrowUp: [0, -CELL], ArrowDown: [0, CELL] }[e.key], it = item();
    if (e.key === 'Enter' && KINDS.includes(tool)) { e.preventDefault(); const l = st.layout, big = tool === 'zones' ? 8 : 2; add(tool, { x: SNAP(l.widthFt / 2), y: SNAP(l.lengthFt / 2), ...(tool === 'docks' ? {} : { w: CELL * big, h: CELL * (tool === 'zones' ? 8 : 1) }) }); svg.focus(); }
    else if (e.key === 'Escape') { sel = null; ruler = null; drop(false); draw(); }
    else if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(); }
    else if (it && step) {
      e.preventDefault(); const l = st.layout, nx = it.x + step[0], ny = it.y + step[1];
      if (nx < 0 || ny < 0 || nx + (it.w ?? CELL) > l.widthFt || ny + (it.h ?? CELL) > l.lengthFt) return;
      const list = family(sel), from = list.map((s) => copyOf(st.layout[s.k][s.i])); edit(() => shift(list, from, ...step));
    }
  });
  $('v-setup').addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    e.preventDefault(); if (e.shiftKey) travel(future, past); else travel(past, future);
  });

  // ---------- controls ----------
  $('tools').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tool = b.dataset.t; ruler = null; if (tool !== 'select') sel = null; say(''); draw(); };
  $('undo').onclick = () => travel(past, future); $('redo').onclick = () => travel(future, past);
  $('imgon').onchange = paint; $('body').onchange = report;
  $('pick').onchange = (e) => { const [k, i] = e.target.value.split(':'); sel = k ? { k, i: +i } : null; tool = 'select'; draw(); };
  $('inspect').addEventListener('change', (e) => {
    const f = e.target.dataset.f; if (!f || !item()) return;
    const raw = e.target.value.trim(), v = +raw;
    if (f === 'name' ? !raw : raw === '' || !Number.isFinite(v)) { draw(); return; }
    const s = sel, list = f === 'x' || f === 'y' ? family(s) : null, from = list?.map((q) => copyOf(st.layout[q.k][q.i]));
    edit((l) => {
      const q = l[s.k][s.i];
      if (f === 'name') q.name = raw; else if (f === 'clearanceIn') q.clearanceIn = Math.max(0, Math.min(200, v));
      else if (list) { const d = Math.max(0, SNAP(v)) - q[f]; shift(list, from, f === 'x' ? d : 0, f === 'y' ? d : 0); } else q[f] = Math.max(CELL, SNAP(v));
    });
  });
  $('inspect').addEventListener('click', (e) => {
    if (e.target.id === 'del') remove();
    if (e.target.id === 'rgo') repeat(Math.max(1, Math.min(100, Math.floor(+$('rn').value) || 1)), Math.max(0, +$('rg').value || 0), $('rd').value === 'd');
  });
  for (const [id, k] of [['fw', 'widthFt'], ['fh', 'lengthFt']]) $(id).onchange = (e) => { const v = SNAP(+e.target.value); e.target.blur(); if (v >= CELL && v <= 1e5) edit((l) => { l[k] = v; }); else draw(); };
  $('fname').onchange = (e) => { const v = e.target.value.trim(); if (v) edit((l) => { l.name = v; }); else { e.target.blur(); draw(); } };
  $('scaleform').onsubmit = (e) => { e.preventDefault(); const v = +$('known').value; if (ruler && v > 0 && v <= 2000) { $('known').value = ''; rescale(v); } else say('Enter the length in feet.'); };

  const replace = (layout, imgW, msg) => { past.push(copyOf(st)); future.length = 0; st = { layout, imgW }; sel = ruler = null; save(); draw(); say(msg); };
  $('imgfile').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!file.type.startsWith('image/')) { say(`${file.name} is not an image. Save a PDF or CAD drawing as PNG or JPG first.`); return; }
    const url = URL.createObjectURL(file);
    try {
      const pic = new Image(); pic.src = url; await pic.decode();
      const w = pic.naturalWidth, h = pic.naturalHeight; if (!w || !h) throw new Error('empty');
      const k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, 0, 0, c.width, c.height);
      img = { src: c.toDataURL('image/jpeg', 0.8), ratio: h / w }; tool = 'scale'; $('imgon').checked = true;
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60).trim() || 'My floor';
      replace(blankLayout(200, Math.max(CELL, Math.ceil(200 * img.ratio / CELL - 0.2) * CELL), name), 200, '');
      say(`Loaded ${file.name}. Set the scale first: drag along a length you know.${saved ? '' : ' The picture is too large to remember, so finish tracing before you close the page.'}`);
    } catch { say(`Could not open ${file.name}. Use a PNG or JPG.`); } finally { URL.revokeObjectURL(url); }
  };
  const fromText = (text, what) => { try { const l = cleanLayout(JSON.parse(text)); img = null; tool = 'select'; replace(l, 0, `Loaded ${l.name}.`); return true; } catch (err) { say(`Could not load ${what}. ${err instanceof SyntaxError ? 'It is not valid JSON.' : err.message}`); return false; } };
  $('layfile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) fromText(await f.text(), f.name); };
  $('laypaste').onclick = () => { if (fromText($('laytext').value, 'the pasted layout')) $('laytext').value = ''; };
  $('laycopy').onclick = () => copy(JSON.stringify(st.layout), 'setupmsg', 'Layout copied. Paste it here on another device to load it.');
  $('blank').onclick = () => { img = null; tool = 'zones'; replace(blankLayout(), 0, 'Started an empty floor. Undo brings the last one back, without its picture.'); };
  $('example').onclick = () => { img = null; tool = 'select'; replace(demoLayout(), 0, 'Loaded the example floor.'); };
  $('usefloor').onclick = () => { const l = cleanLayout(st.layout); if (!checkLayout(l, $('body').value).errors.length) onUse(l, $('body').value); };
  new ResizeObserver(() => { if ($('planwrap').clientWidth) paint(); }).observe($('planwrap'));

  load();
  return { show() { $('body').value = current().chassis; draw(); } };
}
