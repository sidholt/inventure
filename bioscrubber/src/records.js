// Hash-chained record log. Editing, removing or reordering any entry breaks every later hash.
import { sha256 } from './sha256.js';

const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',')}}`
  : JSON.stringify(v ?? null);

export const GENESIS = '0'.repeat(64);

export function append(log, body) {
  const seq = log.length + 1, prev = log.length ? log[log.length - 1].hash : GENESIS;
  const rec = { seq, prev, body };
  rec.hash = sha256(canon(rec));
  log.push(rec);
  return rec;
}

// Returns null if intact, else the sequence number of the first bad record.
export function firstBroken(log) {
  let prev = GENESIS;
  for (let i = 0; i < log.length; i++) {
    const { seq, body, hash } = log[i];
    if (seq !== i + 1 || log[i].prev !== prev || sha256(canon({ seq, prev, body })) !== hash) return i + 1;
    prev = hash;
  }
  return null;
}

// Quote every field; neutralize leading formula characters for spreadsheet apps.
const cell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};
export function toCsv(log, fmt) {
  const cols = ['seq', 'kind', 'zone', 'rover', 'start', 'end', 'reached_sqft', 'cleaned_sqft', 'biofilm_before', 'biofilm_after',
    'hocl_ppm', 'uvc_dose_mj_cm2', 'sterilized_before_entry', 'water_recovered_gal', 'status', 'signed_by', 'ref', 'note', 'prev_hash', 'hash'];
  const rows = log.map((r) => {
    const b = r.body;
    return [r.seq, b.kind, b.zone, b.rover, b.start === undefined ? '' : fmt(b.start), fmt(b.end), b.reachSqft, b.cleanedSqft, b.bioBefore, b.bioAfter,
      b.hoclPpm, b.uvcDose, b.sterilized, b.waterGal, b.outcome, b.by, b.ref, b.note, r.prev, r.hash].map(cell).join(',');
  });
  return [cols.join(','), ...rows].join('\r\n');
}
