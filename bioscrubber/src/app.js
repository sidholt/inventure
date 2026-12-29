import { CELL_SQFT, DEFAULT_ZONES, MARGIN_IN } from './facility.js';
import { LIMITS, apply, isLive, signedBy, zoneSummary, fromJsonl, toJsonl } from './store.js';
import { firstBroken, toCsv } from './records.js';
import { startSession, runTo } from './session.js';
import { DEFAULT_PLAN, planFor, recommend } from './planner.js';
import { RATES } from './sim.js';
import { initSetup } from './setup.js';

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (v) => Math.round(v).toLocaleString('en-US'), usd = (v) => `${v < 0 ? '−' : ''}$${fmt(Math.abs(v))}`;
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: run without saving */ } } };
const RUN = 'underbench.run.v1', PLAN = 'underbench.plan.v1', PREF = 'underbench.pref.v1';
const pref = { layer: 'water', signer: '', ...store.get(PREF) };
const savePref = () => store.set(PREF, pref);

// ---------- session ----------
let ses = null, S = null, speed = 1;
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
const act = (op) => { if (ses) ses.act(op); else apply(S, { ...op, t: S.t }); persist(); render(); };

const date = (t) => { const [y, m, d] = S.header.base.split('-').map(Number); return new Date(y, m - 1, d, 0, Math.floor(t)); };
const hm = (t) => date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dhm = (t) => `${date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${hm(t)}`;
const iso = (t) => { const d = date(t), p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const span = (m) => m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
const zname = (id) => `Zone ${id}, ${S.floor.byId[id].name.toLowerCase().replace(/^nft/, 'NFT')}`;

// ---------- map ----------
const LAYERS = {
  water: { key: 'wet', lo: 0.3, hi: 4, unit: 'mm', name: 'Water', ends: ['0', '4+ mm'], note: 'Water depth when a rover last passed, before it was recovered. The straight damp lines are floor drains, which never raise an alert.' },
  bio: { key: 'bio', lo: 0, hi: 80, unit: '', name: 'Biofilm', ends: ['0', '80+'], note: 'Biofilm index after the last pass.' },
  rh: { key: 'rh', lo: 68, hi: 95, unit: '%', name: 'Humidity', ends: ['68%', '95%'], note: `Relative humidity at floor level. Pockets at or above ${LIMITS.rhPct}% raise an airflow alert.` },
  co2: { key: 'co2', lo: 800, hi: 1700, unit: 'ppm', name: 'CO₂', ends: ['800', '1,700 ppm'], note: `CO₂ at floor level. Pockets at or above ${fmt(LIMITS.co2Ppm)} ppm raise an airflow alert.` },
};
const probe = document.createElement('canvas').getContext('2d');
const base = document.createElement('canvas'); // one pixel per floor cell, scaled up on the map
let C = {}, focusAlert = null;
function readColors() {
  const el = document.createElement('i'); document.body.append(el);
  for (const k of ['floor', 'rack', 'wall', 'safety', 'far', 'midc', 'ink', 'bg', 'crit', 'mute']) {
    el.style.color = `var(--${k})`; probe.fillStyle = getComputedStyle(el).color; probe.fillRect(0, 0, 1, 1); C[k] = [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }
  el.remove();
}
const css = (c) => `rgb(${c.join(',')})`, mix = (a, b, f) => a.map((v, k) => Math.round(v + (b[k] - v) * f));
const ramp = (f, base) => f < 0.5 ? mix(base, C.midc, f * 2) : mix(C.midc, C.far, f * 2 - 1);
const pos = {}; // smoothed rover positions
function drawMap() {
  const cv = $('map'), room = $('mapwrap').clientWidth; if (!room) return;
  const F = S.floor, { W, H } = F, wpx = Math.round(Math.min(room, 720 * W / H)), u = wpx / W, dpr = Math.min(2, devicePixelRatio || 1), hpx = Math.round(u * H);
  if (cv.width !== Math.round(wpx * dpr) || cv.height !== Math.round(hpx * dpr)) { cv.width = Math.round(wpx * dpr); cv.height = Math.round(hpx * dpr); cv.style.width = `${wpx}px`; cv.style.height = `${hpx}px`; }
  const g = cv.getContext('2d'), L = LAYERS[pref.layer], data = S.cells[L.key];
  if (base.width !== W || base.height !== H) { base.width = W; base.height = H; }
  const bg = base.getContext('2d'), pic = bg.createImageData(W, H);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (let i = 0; i < W * H; i++) {
    const under = F.rack[i] ? C.rack : C.floor, v = data[i];
    const f = v >= L.lo ? Math.min(1, (v - L.lo) / (L.hi - L.lo)) : 0;
    const c = F.wall[i] ? C.wall : f > 0 ? ramp(f, under) : under, k = i * 4;
    pic.data[k] = c[0]; pic.data[k + 1] = c[1]; pic.data[k + 2] = c[2]; pic.data[k + 3] = 255;
  }
  bg.putImageData(pic, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(base, 0, 0, wpx, hpx);
  g.textBaseline = 'middle';
  for (const z of F.zones) {
    g.strokeStyle = css(C.safety); g.lineWidth = Math.max(1.5, u * 0.3); g.strokeRect((z.x0 + 0.35) * u, (z.y0 + 0.35) * u, (z.w - 0.7) * u, (z.h - 0.7) * u);
    if (!z.reach) { // hatch what the rover cannot get under
      g.save(); g.beginPath();
      z.cells.forEach((i) => { if (!F.open[i]) g.rect((i % W) * u, ((i / W) | 0) * u, u, u); });
      g.clip(); g.strokeStyle = css(C.mute); g.globalAlpha = 0.6; g.lineWidth = 1; g.beginPath();
      for (let k = -z.h; k < z.w; k += 1.4) { g.moveTo((z.x0 + k) * u, z.y0 * u); g.lineTo((z.x0 + k + z.h) * u, (z.y0 + z.h) * u); }
      g.stroke(); g.restore();
    }
  }
  // On the example floor, zone names are painted in the transfer aisle, clear of the readings.
  const fs = Math.max(11, Math.min(17, u * 1.35)); g.font = `700 ${fs}px "Barlow Condensed",sans-serif`; g.fillStyle = css(C.ink);
  if (S.header.layout) for (const z of F.zones) {
    let t = `${z.id}  ${z.name}`; if (g.measureText(t).width + 10 > z.w * u) t = z.id;
    const tw = g.measureText(t).width + 10; g.fillStyle = css(C.safety); g.fillRect(z.x0 * u, z.y0 * u, tw, fs + 5); g.fillStyle = '#13211b'; g.fillText(t, z.x0 * u + 5, z.y0 * u + (fs + 5) / 2 + 1);
  } else for (const z of F.zones) { g.fillText(`${z.id}  ${z.name}`, (z.x0 + (z.x0 ? 20 : 0) + 1) * u, (z.y0 ? 21.15 : 18.85) * u, 17 * u); }
  for (const a of S.alerts.filter(isLive)) {
    const m = Object.keys(a.members).map(Number), xs = m.map((i) => i % W), ys = m.map((i) => (i / W) | 0);
    const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 2, y0 = Math.min(...ys) - 1, y1 = Math.max(...ys) + 2;
    g.strokeStyle = css(a.kind === 'water' ? C.crit : C.ink); g.lineWidth = focusAlert === a.id ? 4 : 2; g.setLineDash(a.kind === 'air' ? [5, 4] : []);
    g.strokeRect(x0 * u, y0 * u, (x1 - x0) * u, (y1 - y0) * u); g.setLineDash([]);
    g.font = `700 13px Barlow,sans-serif`; const tw = g.measureText(a.id).width + 8, ty = y0 * u - 17 < 0 ? y1 * u : y0 * u - 17;
    g.fillStyle = g.strokeStyle; g.fillRect(x0 * u, ty, tw, 17); g.fillStyle = css(C.bg); g.fillText(a.id, x0 * u + 4, ty + 9);
  }
  for (const r of Object.values(S.rovers)) {
    const p = (pos[r.rover] ??= { x: r.x, y: r.y }); p.x += (r.x - p.x) * 0.35; p.y += (r.y - p.y) * 0.35;
    const s = Math.max(17, Math.min(24, u * 1.9)), keep = (q, hi) => Math.max(s / 2 + 1, Math.min(hi - s / 2 - 1, q)), cx = keep((p.x + 0.5) * u, wpx), cy = keep((p.y + 0.5) * u, hpx);
    g.fillStyle = '#ffd21f'; g.strokeStyle = '#13211b'; g.lineWidth = 2; g.beginPath(); g.roundRect(cx - s / 2, cy - s / 2, s, s, 4); g.fill(); g.stroke();
    g.fillStyle = '#13211b'; g.font = '700 12px Barlow,sans-serif'; g.textAlign = 'center'; g.fillText(r.rover, cx, cy + 1); g.textAlign = 'start';
  }
}
function tip(ev) {
  const { W, H, idx } = S.floor;
  const b = $('map').getBoundingClientRect(), x = Math.floor(((ev.clientX - b.left) / b.width) * W), y = Math.floor(((ev.clientY - b.top) / b.height) * H), t = $('tip');
  const i = idx(x, y), z = S.floor.zone[i];
  if (x < 0 || y < 0 || x >= W || y >= H || !z || S.floor.wall[i]) { t.hidden = true; return; }
  const c = S.cells, L = LAYERS[pref.layer];
  t.textContent = !S.floor.open[i] ? `Zone ${z}\nToo low for this rover` : !(c.seen[i] >= 0) ? `Zone ${z}\nNot visited yet`
    : `${L.name} ${+c[L.key][i].toFixed(1)} ${L.unit}\nZone ${z}, ${S.floor.drain[i] ? 'floor drain' : S.floor.rack[i] ? 'under rack' : 'aisle'}\nSeen ${hm(c.seen[i])}, floor ${c.temp[i].toFixed(0)} °F`;
  t.hidden = false; const px = ev.clientX - b.left, py = ev.clientY - b.top;
  t.style.left = `${Math.max(0, Math.min(b.width - 200, px + 14))}px`; t.style.top = `${py > b.height / 2 ? py - 90 : py + 16}px`;
}

// ---------- floor view ----------
const ICON = {
  water: '<svg viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="M10 1c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/></svg>',
  air: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 7h10a3 3 0 1 0-3-3M2 11h14a2.500 2.500 0 1 1-2.500 2.500M2 15h6"/></svg>',
  ok: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.500" aria-hidden="true"><path d="M3 11l5 5 9-12"/></svg>',
};
const STATE = { docked: 'Docked, servicing or charging', transit: 'Driving to', clean: 'Scrubbing', patrol: 'Patrolling', recheck: 'Rechecking', returning: 'Returning to dock' };
const title = (a) => a.kind === 'air' ? 'Stagnant air pocket' : a.returned ? (isLive(a) ? 'Active leak' : 'Leak') : 'Standing water';
const status = (a) => ({ open: 'Needs someone', acknowledged: `${a.by ?? 'Someone'} is on it`, repaired: 'Marked fixed, waiting for a rover to confirm it is dry', verified: 'Fixed and confirmed by a rover', cleared: 'Cleared without a repair' })[a.status];
const facts = (a) => a.kind === 'air' ? `${fmt(a.peakSqft)} sq ft, up to ${a.rh}% humidity and ${fmt(a.co2)} ppm CO₂`
  : [`${fmt(a.peakSqft)} sq ft wet at its largest`, a.rate ? `at least ${a.rate} gal/h` : '', `${a.recovered.toFixed(1)} gal recovered`, a.coldF >= 2 ? `${Math.round(a.coldF)} °F colder than the floor` : ''].filter(Boolean).join(', ');
let fixing = null, alertSig = '';
const openDetails = new Set();
function alertHtml(a) {
  const live = isLive(a);
  return `<div class="alert" data-a="${esc(a.id)}"><h3><span class="${!live ? 'okc' : a.kind === 'water' ? 'hot' : ''}">${live ? ICON[a.kind] : ICON.ok}</span><span>${esc(a.id)} ${title(a)}</span></h3>
  <p>${esc(zname(a.zone))}. Found ${hm(a.openedAt)}.</p><p>${facts(a)}.</p><p><b>${esc(status(a))}</b></p>
  ${fixing === a.id ? `<form class="repairform"><label>Your name<input id="fixby" required maxlength="80" value="${esc(pref.signer)}"></label><label>What was done<input id="fixnote" maxlength="300" placeholder="${a.kind === 'air' ? 'Moved a circulation fan' : 'Replaced a clogged dripper'}"></label><div class="acts"><button class="go">Mark fixed</button><button type="button" data-do="cancel">Cancel</button></div></form>`
    : a.status === 'open' || a.status === 'acknowledged' ? `<div class="acts">${a.status === 'open' ? '<button class="go" data-do="ack">Take this</button>' : ''}<button data-do="fix">Mark fixed</button></div>` : ''}
  <details ${openDetails.has(a.id) ? 'open' : ''}><summary>History</summary><ol>${a.timeline.map((q) => `<li>${hm(q.t)}: ${esc(q.text)}</li>`).join('')}</ol></details></div>`;
}
function renderAlerts() {
  const list = [...S.alerts].sort((a, b) => isLive(b) - isLive(a) || (a.kind === 'air') - (b.kind === 'air') || b.openedAt - a.openedAt);
  const sig = JSON.stringify([fixing, list.map((a) => [a.id, a.status, a.peakSqft, a.rate, a.recovered.toFixed(1), a.timeline.length])]);
  if (sig === alertSig || (fixing && $('fixby') && alertSig)) return; // never redraw under someone typing
  alertSig = sig; const id = document.activeElement?.closest?.('.alert')?.dataset.a, what = document.activeElement?.dataset?.do;
  $('alerts').innerHTML = list.length ? list.map(alertHtml).join('') : '<p>No water or airflow problems found so far.</p>';
  if (id && what) $('alerts').querySelector(`[data-a="${CSS.escape(id)}"] [data-do="${what}"]`)?.focus();
}
const gauge = (n, v) => `<div class="gauge"><span>${n}</span><i><i style="width:${v}%"></i></i><span>${v}%</span></div>`;
function renderFloor() {
  const live = S.alerts.filter(isLive), leaks = live.filter((a) => a.kind === 'water' && a.status !== 'repaired'), open = leaks.filter((a) => a.status === 'open');
  const one = (k, n) => `${k} ${n}${k === 1 ? '' : 's'}`;
  const text = open.length ? `${one(open.length, 'leak')} ${open.length === 1 ? 'needs' : 'need'} someone in ${open.length === 1 ? 'zone' : 'zones'} ${[...new Set(open.map((a) => a.zone))].sort().join(', ')}`
    : leaks.length ? `${one(leaks.length, 'leak')} being worked on` : live.some((a) => a.kind === 'water') ? 'Waiting for rovers to confirm repairs' : live.length ? 'No leaks; airflow needs a look' : 'The floor is clear';
  if ($('headline').textContent !== text) $('headline').textContent = text;
  $('clock').textContent = dhm(S.t);
  $('rovers').innerHTML = Object.values(S.rovers).map((r) => `<div><b>${esc(r.rover)}</b><p>${esc(STATE[r.state] ?? r.state)}${r.zone && r.state !== 'docked' && r.state !== 'returning' ? ` zone ${esc(r.zone)}` : ''}</p>${gauge('Battery', Math.round(r.battery))}${gauge('Solution', Math.round(r.clean * 100))}${gauge('Recovery', Math.round(r.dirty * 100))}</div>`).join('');
  $('zones').tBodies[0].innerHTML = S.floor.zones.map((z) => { const q = zoneSummary(S, z.id), d = (v) => v ?? '–';
    return `<tr><td class="name"><b>${z.id}</b> ${esc(z.name)}</td><td>${q.lastClean === null ? 'Not yet' : dhm(q.lastClean)}</td><td>${d(q.before)}</td><td>${d(q.after)}</td><td>${d(q.bioNow)}</td><td>${q.humidSqft ? `${fmt(q.humidSqft)} sq ft` : 'None'}</td><td>${q.reachPct}%${q.reach || q.reachPct === 100 ? '' : `, racks at ${z.clearanceIn} in are too low`}</td></tr>`; }).join('');
  renderAlerts();
}
function renderControls() {
  document.querySelectorAll('#speed button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.s === speed));
  document.querySelectorAll('#layer button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.l === pref.layer));
  const L = LAYERS[pref.layer]; $('mapnote').textContent = L.key === 'wet' && !S.floor.drain.includes(1) ? 'Water depth when a rover last passed, before it was recovered.' : L.note;
  $('scale').innerHTML = `${L.ends[0]} <i style="background:linear-gradient(90deg,${[0, 0.5, 1].map((f) => css(ramp(f, C.floor)))})"></i> ${L.ends[1]}`;
  $('speed').hidden = $('skip').hidden = !ses;
  $('source').textContent = ses ? `Simulated rovers, ${S.header.name}` : `Telemetry file: ${S.header.name}`;
}

// ---------- records ----------
let recSig = '';
function zoneFilter() {
  const f = $('f-zone'), v = f.value; f.innerHTML = '<option value="">All zones</option>' + S.floor.zones.map((z) => `<option>${z.id}</option>`).join('');
  f.value = S.floor.byId[v] ? v : '';
}
const KIND = { clean: 'Full clean', patrol: 'Leak patrol', incident: 'Alert closed', signoff: 'Sign-off' };
function recText(r) {
  const b = r.body;
  if (b.kind === 'clean') return `Biofilm ${b.bioBefore} to ${b.bioAfter}. ${fmt(b.cleanedSqft)} of ${fmt(b.zoneSqft)} sq ft cleaned${b.reachSqft < b.zoneSqft ? `; ${fmt(b.zoneSqft - b.reachSqft)} sq ft is under racks too low to enter` : ''}. HOCl ${b.hoclPpm} ppm, UV-C ${b.uvcDose} mJ/cm².`;
  if (b.kind === 'patrol') return `${fmt(b.seenSqft)} sq ft checked for water, humidity and CO₂. ${b.waterGal} gal recovered.`;
  if (b.kind === 'incident') return `${b.outcome === 'verified' ? 'Repaired and confirmed by a rover' : 'Cleared without a repair'}, ${span(b.end - b.start)} after it was found.${b.note ? ` ${b.note}.` : ''}${b.by ? ` Handled by ${b.by}.` : ''}`;
  return `${b.by} signed record ${b.ref}.`;
}
function renderRecords() {
  const k = $('f-kind').value, z = $('f-zone').value, all = S.records;
  const list = all.filter((r) => (!z || r.body.zone === z) && (!k || (k === 'unsigned' ? r.body.kind === 'clean' && !signedBy(S, r.seq) : r.body.kind === k))).reverse();
  const sig = `${S.header.base}|${all.length}|${all.at(-1)?.hash}|${k}|${z}`; if (sig === recSig) return; recSig = sig;
  const waiting = all.filter((r) => r.body.kind === 'clean' && !signedBy(S, r.seq)).length, bad = firstBroken(all);
  $('rechead').textContent = waiting ? `${waiting} full clean${waiting > 1 ? 's' : ''} waiting for a signature` : all.length ? 'Every full clean is signed' : 'No records yet';
  $('chain').textContent = bad ? `Record ${bad} does not match its hash. The log has been altered from there on.` : `All ${all.length} records match their hashes.`;
  $('chain').className = bad ? 'hot' : 'okc';
  $('reclist').innerHTML = list.slice(0, 200).map((r) => { const b = r.body, by = b.kind === 'clean' && signedBy(S, r.seq);
    return `<article class="rec"><span class="seq">${r.seq}</span><div><h3>${KIND[b.kind]}, zone ${b.zone}</h3><small>${b.start === undefined ? dhm(b.end) : `${dhm(b.start)} to ${hm(b.end)}`}${b.rover ? `, ${esc(b.rover)}` : ''}</small>
    ${b.sterilized === false ? '<p class="hot"><b>Entered from another zone without sterilizing</b></p>' : ''}</div>
    <div><p>${esc(recText(r))}</p><code title="${r.hash}">${r.hash.slice(0, 16)}</code>${b.kind === 'clean' ? `<div class="acts">${by ? `<p class="okc"><b>Signed by ${esc(by)}</b></p>` : `<button data-sign="${r.seq}">Sign off</button>`}</div>` : ''}</div>
    ${b.kind === 'clean' ? `<div class="maps" data-pass="${esc(b.pass)}"><div><canvas></canvas>Before</div><div><canvas></canvas>After</div></div>` : ''}</article>`; }).join('') || '<p>Nothing matches these filters.</p>';
  if (list.length > 200) $('reclist').insertAdjacentHTML('beforeend', `<p class="note">Showing the newest 200 of ${list.length}. The CSV has all of them.</p>`);
  document.querySelectorAll('.maps').forEach((m) => { const p = S.passes[m.dataset.pass]; if (!p) return; const zn = S.floor.byId[p.zone];
    [p.before, p.after].forEach((src, q) => { const g = Object.assign(m.querySelectorAll('canvas')[q], { width: zn.w, height: zn.h }).getContext('2d'), { W } = S.floor;
      zn.cells.forEach((i) => { const v = src[i]; g.fillStyle = css(v === undefined ? C.mute : ramp(Math.min(1, v / 80), C.floor)); g.fillRect((i % W) - zn.x0, ((i / W) | 0) - zn.y0, 1, 1); }); }); });
}

// ---------- fleet plan ----------
const clonePlan = () => JSON.parse(JSON.stringify(DEFAULT_PLAN));
let plan = { ...clonePlan(), ...store.get(PLAN) };
const INPUTS = [['underPct', 'Share of floor under racks, %', 0, 100], ['hours', 'Hours a day rovers may clean', 1, 24], ['manualHours', 'Hours a week spent cleaning under benches now', 0, 2000], ['wage', 'Loaded wage, $ per hour', 0, 200], ['price', 'Subscription, $ per rover per month', 0, 50000]];
function buildPlanForm() {
  $('planzones').innerHTML = plan.zones.map((z, k) => `<tr><td><input id="z${k}n" data-z="${k}" data-f="name" maxlength="40" aria-label="Zone ${k + 1} name" value="${esc(z.name)}"></td><td><input id="z${k}s" data-z="${k}" data-f="sqft" type="number" min="0" max="5000000" step="500" aria-label="Zone ${k + 1} square feet" value="${+z.sqft}"></td><td><input id="z${k}c" data-z="${k}" data-f="clearanceIn" type="number" min="0" max="100" step="0.25" aria-label="Zone ${k + 1} clearance in inches" value="${+z.clearanceIn}"></td><td><button type="button" data-rm="${k}" aria-label="Remove zone ${k + 1}">×</button></td></tr>`).join('');
  $('planinputs').innerHTML = INPUTS.map(([k, l, lo, hi]) => `<label>${l}<input id="p-${k}" data-p="${k}" type="number" min="${lo}" max="${hi}" step="any" value="${+plan[k]}"></label>`).join('');
}
function drawElev() {
  const w = $('elev').clientWidth; if (!w) return;
  // Side view: rack beam at its true height with both bodies under it, one vertical scale.
  const small = w < 620, lw = small ? 0 : 170, v = 4, span = w - lw - 52, bw = (span - 36) / 2;
  let y = 0;
  const rows = plan.zones.map((z) => {
    const hb = Math.max(2, Math.min(20, z.clearanceIn)) * v; y += Math.max(hb, 8.5 * v) + (small ? 46 : 24);
    const body = (h, x) => { const ok = z.clearanceIn >= h + MARGIN_IN, top = y - h * v, bh = (h - 1.2) * v;
      return `<rect x="${x}" y="${top}" width="${bw}" height="${bh}" rx="4" fill="${ok ? '#ffd21f' : 'none'}" stroke="${ok ? '#13211b' : 'var(--crit)'}" stroke-width="1.5" ${ok ? '' : 'stroke-dasharray="5 4"'}/>${ok ? [0.12, 0.88].map((f) => `<circle cx="${x + bw * f}" cy="${y - 5}" r="5" fill="#13211b" stroke="var(--bg)"/>`).join('') : ''}<text x="${x + bw / 2}" y="${top + bh / 2 + 5}" text-anchor="middle" font-size="14" font-weight="600" fill="${ok ? '#13211b' : 'var(--crit)'}">${h} in ${ok ? 'fits' : small ? 'too tall' : 'does not fit'}</text>`; };
    return `<text x="0" y="${small ? y - Math.max(hb, 8.5 * v) - 12 : y - 12}" font-size="16" font-weight="600" fill="var(--ink)">${esc(z.name.slice(0, 22))}</text><rect x="${lw}" y="${y}" width="${span}" height="2" fill="var(--mute)"/>${body(7, lw + 12)}${body(8.5, lw + 24 + bw)}<rect x="${lw}" y="${y - hb - 5}" width="${span}" height="5" fill="var(--wall)"/><text x="${lw + span + 6}" y="${y - hb + 3}" font-size="14" fill="var(--ink)">${+z.clearanceIn} in</text>`;
  }).join('');
  $('elev').innerHTML = `<svg height="${y + 6}" role="img" aria-label="Clearance of each zone against both chassis heights">${rows}</svg>`;
}
function renderPlan() {
  const a = planFor(plan, '7'), b = planFor(plan, '8.5'), best = recommend(plan), rest = best.chassis.id === '7' ? b : a, bi = best.chassis.id === '7' ? 0 : 1;
  $('planhead').textContent = best.units ? `${best.units} rover${best.units > 1 ? 's' : ''} on the ${best.chassis.id} in chassis` : 'Add some floor to size a fleet';
  const less = rest.missed - best.missed;
  const why = less > 1 ? `It reaches ${fmt(less)} sq ft that the ${rest.chassis.id} in body cannot.`
    : `Both bodies reach the same floor; this one needs ${best.units < rest.units ? 'fewer rovers' : `${rest.trips - best.trips} fewer dock trips a day`}.`;
  $('planwhy').textContent = !best.units ? '' : `${why} ${best.net >= 0 ? `Labor saved covers the subscription with ${usd(best.net)} a month to spare.` : `Labor saved falls ${usd(-best.net)} a month short of the subscription, so avoided crop loss would have to make up the rest.`}`;
  const rows = [['Floor reached', (p) => `${fmt(p.reached)} sq ft`], ['Left for hand cleaning', (p) => `${fmt(p.missed)} sq ft`], ['Rovers needed', (p) => p.units], ['Scrubbing time per tank', (p) => `${Math.round(p.tankMin)} min`], ['Dock trips a day, whole fleet', (p) => p.trips], ['Labor saved a month', (p) => usd(p.labor)], ['Subscription a month', (p) => usd(p.subscription)], ['Highest price labor alone pays for', (p) => `${usd(p.breakeven)} per rover`]];
  $('compare').tBodies[0].innerHTML = rows.map(([l, f]) => `<tr><td>${l}</td>${[a, b].map((p, k) => `<td class="${k === bi ? 'best' : ''}">${f(p)}</td>`).join('')}</tr>`).join('');
  $('assume').textContent = `Rovers clean every reachable square foot once a day. A 16 in squeegee at 1 ft/s nets ${RATES.cleanSqftMin} sq ft a minute after overlap and turns, using ${RATES.galPer1000Sqft} gallon per 1,000 sq ft. The 7 in body carries ${a.chassis.tankGal} gal and the 8.5 in body ${b.chassis.tankGal} gal. A dock stop takes ${RATES.serviceMin} minutes; the battery runs ${RATES.batteryMin} minutes and refills in ${RATES.chargeMin}, partly during those stops. On these figures charging, not tank size, sets the pace, so a bigger tank means fewer dock trips but no more floor per hour. A rack needs ${MARGIN_IN} in more than the chassis height. Labor saved is today's hours times the share of floor reached. These are design estimates, and the wage, hours and subscription are example figures: replace them with pilot measurements.`;
  const own = linked();
  $('applyplan').textContent = own ? `Run these clearances on ${S.header.name}` : 'Run the first four zones on the example floor';
  $('applyplan').disabled = !own && plan.zones.length < 4;
  $('applymsg').textContent = `This restarts the simulated night with the ${best.chassis.id} in body and these clearances. The map keeps its own zone sizes.`;
  drawElev();
}
// True while the plan's zones were filled in from the imported floor now on the map.
const linked = () => Boolean(S.header.layout && plan.from && plan.from === S.header.name && plan.zones.some((z) => S.floor.byId[z.id]));
const planChanged = () => { store.set(PLAN, plan); renderPlan(); };

// ---------- wiring ----------
const VIEWS = ['floor', 'records', 'fleet', 'setup'];
function view() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'floor';
  for (const k of VIEWS) $(`v-${k}`).hidden = k !== v;
  document.querySelectorAll('nav a').forEach((a) => a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  return v;
}
function render() { const v = view(); if (v === 'floor') { renderFloor(); drawMap(); } else if (v === 'records') renderRecords(); }
function show() { zoneFilter(); render(); renderControls(); const v = view(); if (v === 'fleet') renderPlan(); if (v === 'setup') setup.show(); }
addEventListener('hashchange', () => { show(); scrollTo(0, 0); });
$('speed').onclick = (e) => { const b = e.target.closest('button'); if (b) { speed = +b.dataset.s; renderControls(); persist(); } };
$('skip').onclick = () => { runTo(ses, ses.sim.tick + 600); persist(); render(); };
$('layer').onclick = (e) => { const b = e.target.closest('button'); if (b) { pref.layer = b.dataset.l; savePref(); renderControls(); drawMap(); } };
$('map').addEventListener('pointermove', tip); $('map').addEventListener('pointerdown', tip); $('map').addEventListener('pointerleave', () => { $('tip').hidden = true; });
$('alerts').addEventListener('click', (e) => {
  const id = e.target.closest('.alert')?.dataset.a, d = e.target.closest('[data-do]')?.dataset.do; if (!d) return;
  alertSig = '';
  if (d === 'ack') { act({ type: 'ack', alert: id, by: pref.signer || 'Floor crew' }); return; }
  fixing = d === 'fix' ? id : null; renderAlerts(); if (fixing) $('fixby').focus();
});
$('alerts').addEventListener('submit', (e) => {
  e.preventDefault(); const by = $('fixby').value.trim(), note = $('fixnote').value.trim().replace(/\.+$/, ''); if (!by) return;
  const alert = fixing; pref.signer = by; $('signer').value = by; savePref(); fixing = null; alertSig = '';
  act({ type: 'repair', alert, by, ...(note ? { note } : {}) });
});
$('alerts').addEventListener('toggle', (e) => { const id = e.target.closest('.alert')?.dataset.a; if (id) openDetails[e.target.open ? 'add' : 'delete'](id); }, true);
for (const t of ['pointerover', 'focusin']) $('alerts').addEventListener(t, (e) => { focusAlert = e.target.closest('.alert')?.dataset.a ?? null; });
$('alerts').addEventListener('pointerleave', () => { focusAlert = null; });

$('signer').value = pref.signer; $('signer').oninput = (e) => { pref.signer = e.target.value.trim(); savePref(); };
$('f-kind').onchange = $('f-zone').onchange = renderRecords;
$('reclist').onclick = (e) => {
  const seq = +e.target.closest('[data-sign]')?.dataset.sign; if (!seq) return;
  if (!pref.signer) { $('recmsg').textContent = 'Enter your name under "Sign as" first.'; $('signer').focus(); return; }
  act({ type: 'signoff', ref: seq, by: pref.signer }); $('recmsg').textContent = `Record ${seq} signed by ${pref.signer}.`;
};
async function copy(text, msg, done) {
  try { await navigator.clipboard.writeText(text); $(msg).textContent = done; } catch { $(msg).textContent = 'The browser blocked copying. Click the page once and try again.'; }
}
$('copycsv').onclick = () => copy(toCsv(S.records, iso), 'recmsg', `${S.records.length} records copied. Paste them into a spreadsheet.`);
$('copytel').onclick = () => copy(toJsonl(S), 'filemsg', `${fmt(S.events.length)} events copied.`);
if (window.top === window) { // embedded viewers block downloads and printing
  $('dlcsv').hidden = $('printrec').hidden = false; $('printrec').onclick = () => print();
  $('dlcsv').onclick = () => { const u = URL.createObjectURL(new Blob(['\ufeff', toCsv(S.records, iso)], { type: 'text/csv' })); Object.assign(document.createElement('a'), { href: u, download: `underbench-records-${S.header.base}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
}
const fresh = () => { fixing = null; alertSig = recSig = ''; for (const k in pos) delete pos[k]; show(); };
$('file').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try { S = fromJsonl(await file.text()); ses = null; fresh(); $('filemsg').textContent = `Loaded ${fmt(S.events.length)} events from ${file.name}.`; } catch (err) { $('filemsg').textContent = `Could not load ${file.name}. ${err.message}`; }
};
$('reset').onclick = () => { newNight(S.header.layout ? { layout: S.header.layout, chassis: S.header.chassis } : {}); persist(); fresh(); $('filemsg').textContent = 'Started a new simulated night. The earlier simulated records are gone.'; };

$('planform').addEventListener('submit', (e) => e.preventDefault());
$('planform').addEventListener('input', ({ target: q }) => {
  const n = Math.min(+q.max || 0, Math.max(+q.min || 0, +q.value || 0));
  if (q.dataset.p) plan[q.dataset.p] = n; else if (q.dataset.z) plan.zones[+q.dataset.z][q.dataset.f] = q.dataset.f === 'name' ? q.value : n;
  planChanged();
});
$('planform').addEventListener('change', ({ target: q }) => { if (q.dataset.p) q.value = plan[q.dataset.p]; else if (q.type === 'number') q.value = plan.zones[+q.dataset.z][q.dataset.f]; });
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
  if (linked()) {
    const by = Object.fromEntries(plan.zones.map((z) => [z.id, z])), l = S.header.layout;
    useFloor({ ...l, zones: l.zones.map((z) => ({ ...z, clearanceIn: by[z.id]?.clearanceIn ?? z.clearanceIn })) }, chassis); return;
  }
  const zones = DEFAULT_ZONES.map((d, k) => ({ id: d.id, name: plan.zones[k].name.trim() || d.name, clearanceIn: plan.zones[k].clearanceIn }));
  newNight({ zones, chassis }); persist(); fresh(); location.hash = '#floor';
};
new ResizeObserver(() => { if (!$('v-fleet').hidden) drawElev(); else if (!$('v-floor').hidden) drawMap(); }).observe(document.querySelector('main'));
const retheme = () => { readColors(); recSig = ''; show(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);
new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

function useFloor(layout, chassis) { newNight({ layout, chassis }); persist(); fresh(); location.hash = '#floor'; }
const setup = initSetup({ current: () => S.header, copy, onUse: useFloor });
readColors(); restore(); buildPlanForm(); show();
document.fonts?.ready.then(drawMap);
let last = performance.now(), owed = 0, painted = 0;
requestAnimationFrame(function frame(now) {
  const dt = Math.min(0.25, (now - last) / 1000); last = now;
  if (ses && speed) { owed += dt * speed * 10; while (owed >= 1) { ses.step(); owed--; } }
  if (!$('v-floor').hidden) drawMap();
  if (now - painted > 500) { painted = now; if (ses && speed) render(); }
  requestAnimationFrame(frame);
});
setInterval(() => { if (ses && speed) persist(); }, 5000);
addEventListener('pagehide', persist);
