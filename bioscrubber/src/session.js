// Ties simulator and store together. Runs are deterministic, so a saved night is just
// its settings, the current tick and the operator's actions: replaying them restores it.
import { createStore, apply, isLive } from './store.js';
import { createSim } from './sim.js';
import { DEFAULT_ZONES } from './facility.js';

export function startSession({ base, chassis = '7', zones = DEFAULT_ZONES, layout, seed = 7 }) {
  const header = { type: 'facility', t: 1080, base, name: layout?.name ?? 'Demo farm', chassis,
    ...(layout ? { layout } : { zones: zones.map(({ id, name, clearanceIn }) => ({ id, name, clearanceIn })) }) };
  const store = createStore(header), sim = createSim(header, (e) => apply(store, e), seed), ops = [];
  const act = (op) => {
    ops.push({ tick: sim.tick, op });
    if (op.type === 'repair') { const a = store.alerts.find((q) => q.id === op.alert); if (a && isLive(a) && a.status !== 'repaired') sim.repair(a); }
    apply(store, { ...op, t: store.t });
  };
  return { store, sim, ops, act, step: () => sim.step(), save: () => ({ base, chassis, zones: header.zones, layout, seed, tick: sim.tick, ops }) };
}

export function runTo(session, tick, ops = []) {
  let k = 0;
  while (true) {
    while (k < ops.length && ops[k].tick <= session.sim.tick) session.act(ops[k++].op);
    if (session.sim.tick >= tick) return session;
    session.step();
  }
}
