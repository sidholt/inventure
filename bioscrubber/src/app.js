import { CELL_SQFT, DEFAULT_ZONES, MARGIN_IN } from './facility.js';
import { LIMITS, apply, isLive, signedBy, zoneSummary, fromJsonl, toJsonl } from './store.js';
import { firstBroken, toCsv } from './records.js';
import { startSession, runTo } from './session.js';
import { DEFAULT_PLAN, planFor, recommend } from './planner.js';
import { RATES } from './sim.js';
import { initSetup } from './setup.js';
import { createMap, LAYERS, shade } from './map.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (v) => Math.round(v).toLocaleString('en-US'), usd = (v) => `${v < 0 ? '−' : ''}$${fmt(Math.abs(v))}`;
const icon = (n) => `<svg aria-hidden="true"><use href="#s-${n}"/></svg>`;
const plural = (k, n) => `${k} ${n}${k === 1 ? '' : 's'}`;
// Replace markup only when it changed, and keep keyboard focus where it was.
function put(el, html) { if (el._h === html) return; const id = el.contains(document.activeElement) ? document.activeElement.id : ''; el._h = html; el.innerHTML = html; if (id) ($(id) ?? el.querySelector('menu button, button'))?.focus({ preventScroll: true }); }
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: run without saving */ } } };
// Keys keep the app's first name so that data people already saved still loads.
const RUN = 'underbench.run.v1', PLAN = 'underbench.plan.v1', PREF = 'underbench.pref.v1';
const pref = { layer: 'water', signer: '', ...store.get(PREF) }; if (!Object.hasOwn(LAYERS, pref.layer)) pref.layer = 'water';
const savePref = () => store.set(PREF, pref);

// ---------- session ----------
let ses = null, S = null, playing = true, fast = false, boost = 0;
function newNight(opts = {}) {
  const d = new Date(); d.setDate(d.getDate() - 1);
  const base = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  ses = runTo(startSession({ base, ...opts }), 23 * 600);
  // Open mid-shift, with one leak already dealt with.
  const first = ses.store.alerts.find((a) => a.kind === 'water');
  if (first) ses.act({ type: 'repair', alert: first.id, by: 'Night crew', note: 'Reseated a dripper line' });
  runTo(ses, 26.2 * 600); S = ses.store;
}
function restore() {
  const v = store.get(RUN);
  try { if (v && v.tick > 0 && v.tick < 100 * 600) { ses = runTo(startSession(v), v.tick, v.ops); S = ses.store; return; } } catch { /* fall through to a new night */ }
  newNight();
}
const persist = () => { if (ses) store.set(RUN, ses.save()); };
const act = (op) => { if (ses) ses.act(op); else apply(S, { ...op, t: S.t }); persist(); map.dirty(); render(); };

const date = (t) => { const [y, m, d] = S.header.base.split('-').map(Number); return new Date(y, m - 1, d, 0, Math.floor(t)); };
const hm = (t) => date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (t) => date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
const iso = (t) => { const d = date(t), p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const span = (m) => m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
const zname = (id) => S.floor.byId[id]?.name ?? `Zone ${id}`;

// ---------- map ----------
let chosen = null;
const map = createMap($('map'), {
  state: () => S, layer: () => pref.layer, selected: () => chosen, alerts: () => S.alerts.filter(isLive), pick: (id) => openAlert(id),
  // The simulator knows positions ten times a minute; a loaded log has only what was reported.
  rovers: () => ses ? ses.sim.rovers.map((r) => ({ id: r.id, x: r.at % S.floor.W, y: (r.at / S.floor.W) | 0 })) : Object.values(S.rovers).map((r) => ({ id: r.rover, x: r.x, y: r.y })),
  tip(q) {
    const t = $('tip'), F = S.floor; if (!q || !F.zone[q.i]) { t.hidden = true; return; }
    const c = S.cells, L = LAYERS[pref.layer], z = zname(F.zone[q.i]);
    t.textContent = !F.open[q.i] ? `Too low for this rover\n${z}` : !(c.seen[q.i] >= 0) ? `Not visited yet\n${z}`
      : `${L.name} ${(+c[L.key][q.i].toFixed(1)).toLocaleString('en-US')} ${L.unit}\n${z}, ${F.drain[q.i] ? 'floor drain' : F.rack[q.i] ? 'under a rack' : 'aisle'}\n${hm(c.seen[q.i])}, ${c.temp[q.i].toFixed(0)} °F`;
    t.hidden = false; const b = t.getBoundingClientRect(); t.style.transform = `translate(${Math.max(8, Math.min(q.w - b.width - 8, q.sx + 14))}px,${q.sy > q.h - 120 ? q.sy - b.height - 12 : q.sy + 16}px)`;
  },
});

// ---------- panel: floats on wide screens, a pull-up sheet on phones ----------
const phone = matchMedia('(max-width: 680px)'), panel = $('panel');
let stop = 1; // 0 full, 1 half, 2 peek
const stops = () => { const h = panel.offsetHeight; return [0, Math.round(h * 0.5), Math.max(0, h - 118)]; };
function settle(n = stop) {
  stop = n;
  if (phone.matches) { const y = stops()[n]; panel.style.setProperty('--y', `${y}px`); map.inset({ l: 0, r: 0, t: 140, b: n === 0 ? 0 : panel.offsetHeight - y }); }
  else map.inset({ l: panel.offsetLeft + panel.offsetWidth, r: 0, t: 60, b: 70 });
}
{
  let drag = null;
  panel.addEventListener('pointerdown', (e) => {
    if (!phone.matches || !(e.target.closest('#grab') || (e.target.closest('.pane>header') && !e.target.closest('button')))) return;
    drag = { y: e.clientY, from: stops()[stop], at: stops()[stop], v: 0, t: e.timeStamp, last: e.clientY, id: e.pointerId, moved: false };
  });
  panel.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) { if (Math.abs(e.clientY - drag.y) < 5) return; drag.moved = true; panel.setPointerCapture(e.pointerId); panel.dataset.drag = ''; }
    drag.v = 0.6 * drag.v + 0.4 * (e.clientY - drag.last) / Math.max(1, e.timeStamp - drag.t); drag.last = e.clientY; drag.t = e.timeStamp;
    let y = drag.from + e.clientY - drag.y; const max = stops()[2]; if (y < 0) y /= 4; if (y > max) y = max + (y - max) / 4; // rubber band past the ends
    drag.at = y; panel.style.setProperty('--y', `${y}px`);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null; delete panel.dataset.drag; if (!d.moved) return;
    const aim = d.at + d.v * 220, s = stops(); settle(s.reduce((b, v, k) => Math.abs(v - aim) < Math.abs(s[b] - aim) ? k : b, 0)); quiet = performance.now();
  };
  let quiet = 0;
  panel.addEventListener('pointerup', end); panel.addEventListener('pointercancel', end);
  $('grab').onclick = () => { if (performance.now() - quiet > 300) settle(stop === 0 ? 2 : stop - 1); };
}

// ---------- floor ----------
const title = (a) => a.kind === 'air' ? 'Stagnant air' : a.returned ? (isLive(a) ? 'Active leak' : 'Leak') : 'Standing water';
const status = (a) => ({ open: 'Needs someone', acknowledged: `${a.by ?? 'Someone'} is on it`, repaired: 'Marked fixed. A rover will check it.', verified: 'Fixed and confirmed by a rover', cleared: 'Cleared without a repair' })[a.status];
const STATE = { docked: 'At the dock', transit: 'Driving to', clean: 'Scrubbing', patrol: 'Patrolling', recheck: 'Rechecking', returning: 'Heading to the dock' };
const badge = (a) => isLive(a) ? `<span class="badge ${a.kind === 'water' ? 'w' : 'a'}">${icon(a.kind)}</span>` : `<span class="badge">${icon('ok')}</span>`;
const figure = (a) => a.kind === 'air' ? `${a.rh}%` : a.rate ? `${a.rate} gal/h` : `${fmt(a.peakSqft)} sq ft`;
function openAlert(id) { chosen = id; const a = S.alerts.find((q) => q.id === id); renderDetail(); $('detail').scrollTop = 0; panel.dataset.open = ''; $('list').inert = true; $('detail').inert = false; if (phone.matches && stop !== 1) settle(1); if (isLive(a)) map.flyTo(a); $('back').focus({ preventScroll: true }); }
function closeAlert(focus = true) { const id = chosen; chosen = null; delete panel.dataset.open; $('list').inert = false; $('detail').inert = true; map.dirty(); if (focus) { map.fit(); $(`al-${id}`)?.focus({ preventScroll: true }); } }
function renderDetail() {
  const a = S.alerts.find((q) => q.id === chosen); if (!a) return;
  const f = a.kind === 'air' ? [['Humidity, highest', `${a.rh}<small> %</small>`], ['CO₂, highest', `${fmt(a.co2)}<small> ppm</small>`], ['Area', `${fmt(a.peakSqft)}<small> sq ft</small>`]]
    : [['Leaking at least', a.rate ? `${a.rate}<small> gal/h</small>` : 'Not known yet'], ['Wet area, largest', `${fmt(a.peakSqft)}<small> sq ft</small>`], ['Water recovered', `${a.recovered.toFixed(1)}<small> gal</small>`], ['Colder than floor', `${Math.round(a.coldF)}<small> °F</small>`]];
  put($('detail'), `<button id="back">${icon('back')}Alerts</button><header><h1>${title(a)}</h1><p>${esc(zname(a.zone))}, zone ${esc(a.zone)}</p></header>
    <dl class="figs">${f.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><p><b class="${a.status === 'open' ? 'hot' : isLive(a) ? '' : 'okc'}">${esc(status(a))}</b></p>
    ${['open', 'acknowledged'].includes(a.status) ? `<menu style="margin-top:14px">${a.status === 'open' ? '<button id="ack" class="go">Take this</button>' : ''}<button id="fix"${a.status === 'open' ? '' : ' class="go"'}>Mark fixed</button></menu>` : ''}
    <h2>History</h2><ol class="story">${[...a.timeline].reverse().map((q) => `<li>${esc(q.text)}<small>${hm(q.t)}</small></li>`).join('')}</ol>`);
}
const ring = (v) => `<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.500" stroke="var(--fill)"/><circle cx="18" cy="18" r="15.500" stroke="${v < 25 ? 'var(--crit)' : 'var(--tint)'}" stroke-dasharray="${(97.4 * v / 100).toFixed(1)} 100" transform="rotate(-90 18 18)"/><text x="18" y="22">${v}</text></svg>`;
function renderFloor() {
  const live = S.alerts.filter(isLive), leaks = live.filter((a) => a.kind === 'water' && a.status !== 'repaired'), open = leaks.filter((a) => a.status === 'open');
  $('headline').textContent = open.length ? `${plural(open.length, 'leak')} ${open.length === 1 ? 'needs' : 'need'} someone` : leaks.length ? `${plural(leaks.length, 'leak')} being worked on` : live.some((a) => a.kind === 'water') ? 'Checking repairs' : live.length ? 'No leaks' : 'All clear';
  const busy = Object.values(S.rovers).filter((r) => r.state !== 'docked').length;
  $('subline').textContent = `${busy} of ${plural(Object.keys(S.rovers).length, 'rover')} out on the floor`;
  $('clock').textContent = hm(S.t);
  const list = [...S.alerts].sort((a, b) => isLive(b) - isLive(a) || (a.kind === 'air') - (b.kind === 'air') || b.openedAt - a.openedAt).slice(0, 30);
  put($('alerts'), list.map((a) => `<li><button class="row" id="al-${esc(a.id)}" data-a="${esc(a.id)}">${badge(a)}<span><b>${title(a)}</b><small>${esc(zname(a.zone))}, ${hm(a.openedAt)}</small></span><span class="val">${isLive(a) ? figure(a) : '<small>Closed</small>'}</span>${icon('next')}</button></li>`).join('') || '<li><p>No water or airflow problems found so far.</p></li>');
  put($('rovers'), Object.values(S.rovers).map((r) => { const b = Math.round(r.battery), go = !['docked', 'returning'].includes(r.state) && r.zone;
    return `<li class="row">${ring(b)}<span><b>Rover ${esc(r.rover.replace(/^R(?=\d)/, ''))}</b><small>${esc(STATE[r.state] ?? r.state)}${go ? ` ${esc(zname(r.zone))}` : ''}</small></span><span class="val"><small>Clean water</small>${Math.round(r.clean * 100)}%</span></li>`; }).join(''));
  put($('zones'), S.floor.zones.map((z) => { const q = zoneSummary(S, z.id);
    return `<li class="row"><span class="badge">${z.id}</span><span><b>${esc(z.name)}</b><small>${q.lastClean === null ? 'Not cleaned yet' : `Cleaned ${hm(q.lastClean)}`}${q.reachPct < 100 ? `. ${q.reachPct}% reachable` : ''}</small></span><span class="val"><small>Biofilm</small>${q.before === null ? '–' : `${Math.round(q.before)} → ${Math.round(q.after)}<span class="wipe"><i style="width:${q.after}%"></i></span>`}</span></li>`; }).join(''));
  if (chosen) renderDetail();
}
const press = (box, on) => { let hit; for (const b of box.children) { const v = on(b); if ((b.getAttribute('aria-pressed') === 'true') !== v || !b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', v); if (v) hit = b; } slide(box, hit); };
const slide = (box, b = box.querySelector('[aria-pressed=true]')) => { if (b?.offsetWidth) { box.style.setProperty('--x', `${b.offsetLeft}px`); box.style.setProperty('--w', `${b.offsetWidth}px`); } };
function renderControls() {
  press($('layer'), (b) => b.dataset.l === pref.layer);
  const L = LAYERS[pref.layer], c = (f) => `rgb(${shade(L, L.lo + (L.hi - L.lo) * f, map.dark()).map((v, k) => k === 3 ? v / 255 : v).join(',')})`;
  put($('scale'), `${L.ends[0]}<i style="background:linear-gradient(90deg,${[0, 0.25, 0.5, 1].map(c).join(',')})"></i>${L.ends[1]}`);
  $('playpause').innerHTML = icon(playing ? 'pause' : 'play'); $('playpause').setAttribute('aria-label', playing ? 'Pause' : 'Play'); $('fast').setAttribute('aria-pressed', fast);
  for (const id of ['playpause', 'fast', 'skip']) $(id).hidden = !ses; $('clock').style.padding = ses ? '' : '10px 14px';
  $('source').textContent = ses ? `${S.header.name}, simulated` : `${S.header.name}, from a file`;
}

// ---------- records ----------
let recSig = ''; const openRec = new Set();
const KIND = { clean: 'Full clean', patrol: 'Leak patrol', incident: 'Alert closed', signoff: 'Signed off' };
const compare = (b) => { const z = S.floor.byId[b.zone]; return `<figure class="cmp" data-pass="${esc(b.pass)}" style="--ar:${z.w}/${z.h}"><canvas></canvas><canvas></canvas><input type="range" min="0" max="100" value="50" aria-label="Slide between before and after"><figcaption><span>Before ${Math.round(b.bioBefore)}</span><span>After ${Math.round(b.bioAfter)}</span></figcaption></figure>`; };
function recText(b) {
  if (b.kind === 'clean') return `Biofilm went from ${b.bioBefore} to ${b.bioAfter}. ${fmt(b.cleanedSqft)} of ${fmt(b.zoneSqft)} sq ft cleaned${b.reachSqft < b.zoneSqft ? `; ${fmt(b.zoneSqft - b.reachSqft)} sq ft could not be reached` : ''}. HOCl ${b.hoclPpm} ppm, UV-C ${b.uvcDose} mJ/cm².`;
  if (b.kind === 'patrol') return `${fmt(b.seenSqft)} sq ft checked for water, humidity and CO₂. ${b.waterGal} gal recovered.`;
  if (b.kind === 'incident') return `${b.outcome === 'verified' ? 'Repaired and confirmed by a rover' : 'Cleared without a repair'}, ${span(b.end - b.start)} after it was found.${b.note ? ` ${b.note}.` : ''}${b.by ? ` Handled by ${b.by}.` : ''}`;
  return `${b.by} signed record ${b.ref}.`;
}
function paintCompare(root) {
  root.querySelectorAll('.cmp').forEach((el) => {
    const p = S.passes[el.dataset.pass]; if (!p) return; const z = S.floor.byId[p.zone], { W } = S.floor, px = document.createElement('canvas'); px.width = z.w; px.height = z.h;
    const x = px.getContext('2d'); [p.before, p.after].forEach((src, k) => {
      const pic = x.createImageData(z.w, z.h); const no = map.dark() ? [74, 78, 74, 255] : [203, 206, 200, 255]; // gray: not cleaned, so nothing to compare
      z.cells.forEach((i) => { pic.data.set(src[i] === undefined ? no : shade(LAYERS.bio, src[i], map.dark()), (((i / W | 0) - z.y0) * z.w + (i % W) - z.x0) * 4); }); x.putImageData(pic, 0, 0);
      const c = el.children[k]; c.width = z.w * 12; c.height = z.h * 12; const g = c.getContext('2d'); g.fillStyle = map.dark() ? '#292c29' : '#f4f5f1'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(px, 0, 0, c.width, c.height);
    });
  });
}
const warn = (b) => b.sterilized === false ? '<p class="hot"><b>Entered from another zone without sterilizing</b></p>' : '';
function renderRecords() {
  const k = $('f-kind').value, z = $('f-zone').value, all = S.records, sig = `${S.header.base}|${all.length}|${all.at(-1)?.hash}|${k}|${z}|${map.dark()}`; if (sig === recSig) return; recSig = sig;
  const wait = all.filter((r) => r.body.kind === 'clean' && !signedBy(S, r.seq)), bad = firstBroken(all);
  $('rechead').textContent = wait.length ? `${plural(wait.length, 'clean')} to sign` : all.length ? 'All signed' : 'No records yet';
  $('chain').textContent = bad ? `Record ${bad} does not match its hash. The log was altered from there on.` : `All ${all.length} records are intact.`; $('chain').className = bad ? 'hot' : '';
  put($('tosign'), wait.slice(-12).reverse().map((r) => `<li>${compare(r.body)}<span><b>${esc(zname(r.body.zone))}</b><small>${day(r.body.end)}, ${hm(r.body.start)} to ${hm(r.body.end)}. ${r.body.cleanedSqft < r.body.zoneSqft ? `${fmt(r.body.zoneSqft - r.body.cleanedSqft)}&nbsp;sq&nbsp;ft in gray was not cleaned.` : 'Whole zone cleaned.'}</small>${warn(r.body)}</span><button class="go" id="sg-${r.seq}" data-sign="${r.seq}">Sign</button></li>`).join(''));
  const list = all.filter((r) => (!z || r.body.zone === z) && (!k || r.body.kind === k)).reverse();
  put($('reclist'), list.slice(0, 200).map((r) => { const b = r.body, by = b.kind === 'clean' && signedBy(S, r.seq);
    return `<li><details data-seq="${r.seq}" ${openRec.has(r.seq) ? 'open' : ''}><summary><span class="badge">${b.kind === 'patrol' ? icon('water') : b.kind === 'clean' ? esc(b.zone) : icon('ok')}</span><span><b>${KIND[b.kind]}</b><small>${esc(zname(b.zone))}${b.rover ? `, rover ${esc(b.rover.replace(/^R(?=\d)/, ''))}` : ''}${by ? `. Signed by ${esc(by)}` : ''}</small></span><time>${hm(b.end)}</time></summary>
      <p>${esc(recText(b))}</p>${warn(b)}${b.kind === 'clean' ? compare(b) : ''}<code>Record ${r.seq}, ${day(b.end)}. ${r.hash}</code></details></li>`; }).join('') || '<li><p>Nothing matches these filters.</p></li>');
  if (list.length > 200) $('reclist').insertAdjacentHTML('beforeend', `<li class="fine">Showing the newest 200 of ${list.length}. The CSV has all of them.</li>`);
  paintCompare($('v-records'));
}
function zoneFilter() { const f = $('f-zone'), v = f.value; f.innerHTML = '<option value="">All zones</option>' + S.floor.zones.map((z) => `<option value="${z.id}">${esc(z.name)}</option>`).join(''); f.value = S.floor.byId[v] ? v : ''; }

// ---------- fleet ----------
const clonePlan = () => JSON.parse(JSON.stringify(DEFAULT_PLAN));
let plan = { ...clonePlan(), ...store.get(PLAN) };
const INPUTS = [['underPct', 'Floor under racks, %', 0, 100, 100], ['hours', 'Cleaning hours a day', 1, 24, 24], ['manualHours', 'Hand-cleaning hours a week today', 0, 300, 2000], ['wage', 'Wage with overhead, $ an hour', 0, 80, 200], ['price', 'Subscription, $ per rover a month', 0, 5000, 50000]];
const track = (el) => el.style.setProperty('--p', `${(100 * (el.value - el.min)) / (el.max - el.min)}%`);
function buildPlanForm() {
  $('planzones').innerHTML = plan.zones.map((z, k) => `<tr><td><input id="z${k}n" data-z="${k}" data-f="name" maxlength="40" aria-label="Zone ${k + 1} name" value="${esc(z.name)}"></td><td><input id="z${k}s" data-z="${k}" data-f="sqft" type="number" inputmode="numeric" min="0" max="5000000" step="500" aria-label="Zone ${k + 1} square feet" value="${+z.sqft}"></td><td><input id="z${k}c" data-z="${k}" data-f="clearanceIn" type="number" inputmode="decimal" min="0" max="100" step="0.25" aria-label="Zone ${k + 1} clearance in inches" value="${+z.clearanceIn}"></td><td><button type="button" data-rm="${k}" aria-label="Remove zone ${k + 1}">×</button></td></tr>`).join('');
  $('planinputs').innerHTML = INPUTS.map(([k, l, lo, hi, cap]) => `<li><label for="p-${k}">${l}</label><input id="p-${k}" data-p="${k}" type="number" inputmode="decimal" min="${lo}" max="${cap}" step="any" value="${+plan[k]}"><input id="r-${k}" data-p="${k}" type="range" min="${lo}" max="${hi}" step="1" value="${+plan[k]}" aria-label="${l}"></li>`).join('');
  $('planinputs').querySelectorAll('[type=range]').forEach(track);
}
function drawElev() {
  const w = $('elev').clientWidth; if (!w) return;
  // Side view: rack beam at its true height with both bodies under it, one vertical scale.
  const small = w < 620, lw = small ? 0 : 180, v = small ? 4 : 4.6, sp = w - lw - 54, bw = (sp - 36) / 2; let y = 0;
  const rows = plan.zones.map((z) => {
    const hb = Math.max(2, Math.min(20, z.clearanceIn)) * v; y += Math.max(hb, 8.5 * v) + (small ? 48 : 30);
    const body = (h, x) => { const ok = z.clearanceIn >= h + MARGIN_IN, top = y - h * v, bh = (h - 1.2) * v, c = ok ? 'var(--tint)' : 'none';
      return `<rect x="${x}" y="${top}" width="${bw}" height="${bh}" rx="9" fill="${c}" ${ok ? '' : 'stroke="var(--crit)" stroke-width="1.5" stroke-dasharray="4 4"'}/>${ok ? [0.12, 0.88].map((f) => `<circle cx="${x + bw * f}" cy="${y - 5}" r="5" fill="var(--ink)"/>`).join('') : ''}<text x="${x + bw / 2}" y="${top + bh / 2 + 5}" text-anchor="middle" font-size="14" font-weight="600" fill="${ok ? 'var(--ontint)' : 'var(--crit)'}">${h} in ${ok ? 'fits' : 'too tall'}</text>`; };
    return `<text x="0" y="${small ? y - Math.max(hb, 8.5 * v) - 14 : y - 14}" font-size="16" font-weight="600" fill="var(--ink)">${esc(z.name.slice(0, 22))}</text><rect x="${lw}" y="${y}" width="${sp}" height="1" fill="var(--line)"/>${body(7, lw + 12)}${body(8.5, lw + 24 + bw)}<rect x="${lw}" y="${y - hb - 6}" width="${sp}" height="6" rx="3" fill="var(--wall)"/><text x="${lw + sp + 8}" y="${y - hb + 2}" font-size="14" fill="var(--mute)">${+z.clearanceIn} in</text>`;
  }).join('');
  $('elev').innerHTML = `<svg height="${y + 6}" role="img" aria-label="Clearance of each zone against both body heights">${rows}</svg>`;
}
// True while the plan's zones were filled in from the imported floor now on the map.
const linked = () => Boolean(S.header.layout && plan.from && plan.from === S.header.name && plan.zones.some((z) => S.floor.byId[z.id]));
function renderPlan() {
  const a = planFor(plan, '7'), b = planFor(plan, '8.5'), best = recommend(plan), rest = best.chassis.id === '7' ? b : a, bi = best.chassis.id === '7' ? 0 : 1, less = rest.missed - best.missed, own = linked();
  $('planhead').textContent = best.units ? `${plural(best.units, 'rover')}, ${best.chassis.id} in body` : 'Add some floor';
  $('planwhy').textContent = !best.units ? 'Give a zone some square feet to size a fleet.' : `${less > 1 ? `It reaches ${fmt(less)} sq ft that the ${rest.chassis.id} in body cannot.` : `Both bodies reach the same floor; this one needs ${best.units < rest.units ? 'fewer rovers' : `${rest.trips - best.trips} fewer dock trips a day`}.`} ${best.net >= 0 ? `Labor saved covers the subscription with ${usd(best.net)} a month to spare.` : `Labor saved falls ${usd(-best.net)} a month short of the subscription.`}`;
  const rows = [['Floor reached', (p) => `${fmt(p.reached)} sq ft`], ['Left to clean by hand', (p) => `${fmt(p.missed)} sq ft`], ['Rovers', (p) => p.units], ['Scrubbing per tank', (p) => `${Math.round(p.tankMin)} min`], ['Dock trips a day', (p) => p.trips], ['Labor saved a month', (p) => usd(p.labor)], ['Subscription a month', (p) => usd(p.subscription)], ['Top price labor alone covers, per rover', (p) => usd(p.breakeven)]];
  put($('compare').tBodies[0], rows.map(([l, f]) => `<tr><td>${l}</td>${[a, b].map((p, k) => `<td class="${k === bi ? 'best' : ''}">${f(p)}</td>`).join('')}</tr>`).join(''));
  [...$('compare').tHead.rows[0].cells].forEach((c, k) => { c.className = k === bi + 1 ? 'best' : ''; });
  $('assume').textContent = `Rovers clean every reachable square foot once a day. A 16 in squeegee at 1 ft/s nets ${RATES.cleanSqftMin} sq ft a minute after overlap and turns, using ${RATES.galPer1000Sqft} gallon per 1,000 sq ft. The 7 in body carries ${a.chassis.tankGal} gal and the 8.5 in body ${b.chassis.tankGal} gal. A dock stop takes ${RATES.serviceMin} minutes; the battery runs ${RATES.batteryMin} minutes and refills in ${RATES.chargeMin}, partly during those stops. On these figures charging, not tank size, sets the pace. A rack needs ${MARGIN_IN} in more than the body height. Labor saved is today's hours times the share of floor reached. These are design estimates, and the wage, hours and subscription are examples: replace them with pilot measurements.`;
  $('applyplan').textContent = own ? `Run on ${S.header.name}` : 'Run on the example floor'; $('applyplan').disabled = !own && plan.zones.length < 4;
  $('applymsg').textContent = `Restarts the simulated night with the ${best.chassis.id} in body and ${own ? 'these' : 'the first four'} clearances. The map keeps its own zone sizes.`;
  drawElev();
}
const planChanged = () => { store.set(PLAN, plan); renderPlan(); };

// ---------- views ----------
const VIEWS = ['floor', 'records', 'fleet', 'setup'];
const view = () => { const v = location.hash.slice(1); return VIEWS.includes(v) ? v : 'floor'; };
function render() { const v = view(); if (v === 'floor') renderFloor(); else if (v === 'records') renderRecords(); }
function show() {
  const v = view(); for (const k of VIEWS) $(`v-${k}`).hidden = k !== v;
  document.querySelectorAll('#bar nav a').forEach((a) => a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  zoneFilter(); render(); renderControls(); if (v === 'floor') settle(); if (v === 'fleet') renderPlan(); if (v === 'setup') { setup.show(); slide($('tools')); }
}
const still = matchMedia('(prefers-reduced-motion: reduce)');
addEventListener('hashchange', () => { if (!document.startViewTransition || still.matches) { show(); return; } const t = document.startViewTransition(show); for (const p of [t.ready, t.finished]) p.catch(() => {}); });
const fresh = () => { closeAlert(false); recSig = ''; openRec.clear(); boost = 0; map.reset(); show(); };
const goFloor = () => { if (view() === 'floor') show(); else location.hash = '#floor'; };

$('playpause').onclick = () => { playing = !playing; renderControls(); persist(); };
$('fast').onclick = () => { fast = !fast; playing = true; renderControls(); };
$('skip').onclick = () => { boost += 600; }; // plays the hour as a time-lapse
$('layer').onclick = (e) => { const b = e.target.closest('button'); if (b) { pref.layer = b.dataset.l; savePref(); map.dirty(); renderControls(); } };
$('zin').onclick = () => map.zoom(1.6); $('zout').onclick = () => map.zoom(1 / 1.6); $('zfit').onclick = () => map.fit();
$('alerts').onclick = (e) => { const id = e.target.closest('[data-a]')?.dataset.a; if (id) openAlert(id); };
$('detail').onclick = (e) => {
  const id = e.target.closest('button')?.id; if (id === 'back') closeAlert();
  if (id === 'ack') act({ type: 'ack', alert: chosen, by: pref.signer || 'Floor crew' });
  if (id === 'fix') { $('fixby').value = pref.signer; $('fixnote').value = ''; $('fixnote').placeholder = S.alerts.find((a) => a.id === chosen).kind === 'air' ? 'Moved a circulation fan' : 'Replaced a clogged dripper'; $('fixdlg').showModal(); }
};
panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && chosen) closeAlert(); });
$('fixcancel').onclick = () => $('fixdlg').close(); $('fixdlg').addEventListener('click', (e) => { if (e.target === $('fixdlg')) $('fixdlg').close(); });
let signing = null;
$('fixform').addEventListener('submit', (e) => {
  e.preventDefault(); const by = $('fixby').value.trim(), note = $('fixnote').value.trim().replace(/\.+$/, ''); if (!by || !chosen) return;
  pref.signer = by; savePref(); $('fixdlg').close(); act({ type: 'repair', alert: chosen, by, ...(note ? { note } : {}) });
});

const sign = (seq) => { act({ type: 'signoff', ref: seq, by: pref.signer }); $('recmsg').textContent = `Record ${seq} signed by ${pref.signer}.`; };
$('f-kind').onchange = $('f-zone').onchange = renderRecords; $('filters').onsubmit = (e) => e.preventDefault();
$('tosign').onclick = (e) => {
  const seq = +e.target.closest('[data-sign]')?.dataset.sign; if (!seq) return;
  if (pref.signer) sign(seq); else { signing = seq; $('signdlg').showModal(); }
};
$('v-records').addEventListener('input', (e) => { const c = e.target.closest('.cmp'); if (c) c.style.setProperty('--x', `${e.target.value}%`); });
$('reclist').addEventListener('toggle', (e) => { const q = +e.target.dataset.seq; if (q) openRec[e.target.open ? 'add' : 'delete'](q); }, true);
$('signform').addEventListener('submit', (e) => { e.preventDefault(); const by = $('signer').value.trim(); if (!by) return; pref.signer = by; savePref(); $('signdlg').close(); sign(signing); });
$('signcancel').onclick = () => $('signdlg').close();
async function copy(text, msg, done) { try { await navigator.clipboard.writeText(text); $(msg).textContent = done; } catch { $(msg).textContent = 'The browser blocked copying. Click the page once and try again.'; } }
$('copycsv').onclick = () => copy(toCsv(S.records, iso), 'recmsg', `${S.records.length} records copied. Paste them into a spreadsheet.`);
$('copytel').onclick = () => copy(toJsonl(S), 'filemsg', `${fmt(S.events.length)} events copied.`);
if (window.top === window) { // embedded viewers block downloads and printing
  $('dlcsv').hidden = $('printrec').hidden = false; $('printrec').onclick = () => print();
  $('dlcsv').onclick = () => { const u = URL.createObjectURL(new Blob(['\ufeff', toCsv(S.records, iso)], { type: 'text/csv' })); Object.assign(document.createElement('a'), { href: u, download: `lustralis-records-${S.header.base}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
}
$('file').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try { S = fromJsonl(await file.text()); ses = null; fresh(); $('filemsg').textContent = `Loaded ${fmt(S.events.length)} events from ${file.name}.`; } catch (err) { $('filemsg').textContent = `Could not load ${file.name}. ${err.message}`; }
};
$('reset').onclick = () => { newNight(S.header.layout ? { layout: S.header.layout, chassis: S.header.chassis } : {}); persist(); fresh(); $('filemsg').textContent = 'Started a new simulated night. The earlier simulated records are gone.'; };

$('planform').addEventListener('submit', (e) => e.preventDefault());
$('planform').addEventListener('input', ({ target: q }) => {
  const n = Math.min(+q.max || 0, Math.max(+q.min || 0, +q.value || 0));
  if (q.dataset.p) { plan[q.dataset.p] = n; const o = $(`${q.type === 'range' ? 'p' : 'r'}-${q.dataset.p}`); o.value = n; track($(`r-${q.dataset.p}`)); } else if (q.dataset.z) plan.zones[+q.dataset.z][q.dataset.f] = q.dataset.f === 'name' ? q.value : n;
  planChanged();
});
$('planform').addEventListener('change', ({ target: q }) => { if (q.type !== 'number') return; q.value = q.dataset.p ? plan[q.dataset.p] : plan.zones[+q.dataset.z][q.dataset.f]; });
$('planzones').onclick = (e) => { const k = e.target.closest('[data-rm]')?.dataset.rm; if (k !== undefined) { plan.zones.splice(+k, 1); buildPlanForm(); planChanged(); } };
$('addzone').onclick = () => { plan.zones.push({ id: `Z${plan.zones.length}`, name: 'New zone', sqft: 10000, clearanceIn: 12 }); buildPlanForm(); planChanged(); $(`z${plan.zones.length - 1}n`).select(); };
$('fromfloor').onclick = () => {
  const F = S.floor, racks = F.zones.reduce((q, z) => q + z.cells.filter((i) => F.rack[i]).length, 0), all = F.zones.reduce((q, z) => q + z.cells.length, 0);
  plan.zones = F.zones.map((z) => ({ id: z.id, name: z.name, sqft: Math.round(z.cells.length * CELL_SQFT), clearanceIn: z.clearanceIn }));
  plan.underPct = Math.round((100 * racks) / all); plan.from = S.header.layout ? S.header.name : undefined; buildPlanForm(); planChanged();
};
$('resetplan').onclick = () => { plan = clonePlan(); buildPlanForm(); planChanged(); };
$('applyplan').onclick = () => {
  const chassis = recommend(plan).chassis.id;
  if (linked()) { const by = Object.fromEntries(plan.zones.map((z) => [z.id, z])), l = S.header.layout; useFloor({ ...l, zones: l.zones.map((z) => ({ ...z, clearanceIn: by[z.id]?.clearanceIn ?? z.clearanceIn })) }, chassis); return; }
  newNight({ zones: DEFAULT_ZONES.map((d, k) => ({ id: d.id, name: plan.zones[k].name.trim() || d.name, clearanceIn: plan.zones[k].clearanceIn })), chassis }); persist(); fresh(); goFloor();
};
function useFloor(layout, chassis) { newNight({ layout, chassis }); persist(); fresh(); goFloor(); }

const setup = initSetup({ current: () => S.header, copy, onUse: useFloor });
$('tools').addEventListener('click', () => slide($('tools')));
new ResizeObserver(() => { const v = view(); if (v === 'fleet') drawElev(); if (v === 'floor') { settle(); slide($('layer')); } if (v === 'setup') slide($('tools')); }).observe(document.querySelector('main'));
const retheme = () => { map.colors(); show(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);
new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

restore(); buildPlanForm(); map.reset(); show();
let last = performance.now(), owed = 0, painted = 0;
requestAnimationFrame(function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
  if (ses) {
    let n = 0; if (playing) { owed += dt * (fast ? 100 : 10); n = Math.floor(owed); owed -= n; }
    const extra = Math.min(boost, 10); boost -= extra; n += extra;
    if (n) { const seen = S.events.length; for (let k = 0; k < n; k++) ses.step(); if (S.events.length !== seen) map.dirty(); }
    if (n && now - painted > (extra ? 120 : 400)) { painted = now; render(); }
  }
  if (view() === 'floor') map.frame(now, dt);
  requestAnimationFrame(frame);
});
setInterval(() => { if (ses && playing) persist(); }, 5000);
addEventListener('pagehide', persist);
