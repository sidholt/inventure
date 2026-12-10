import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoords, findCities, nearestCity, guessState, geocodeAddress, fetchNrel, stateFromNominatim, haversineKm } from '../src/geo.js';
import { STATES, STATE_BY_CODE } from '../src/data/states.js';
import { CITIES } from '../src/data/cities.js';
import { resourceFor, shapedMonthlyGhi, annualMean, CLEARNESS_PATTERN } from '../src/resource.js';
import { monthlyEnergy } from '../src/yield.js';

test('state table: 50 states + DC, all fields finite and plausible', () => {
  assert.equal(STATES.length, 51);
  for (const s of STATES) {
    assert.ok(s.ghi > 2 && s.ghi < 7, `${s.code} ghi`);
    assert.ok(s.rate > 8 && s.rate < 50, `${s.code} rate`);
    assert.ok(s.cost > 2 && s.cost < 5, `${s.code} cost`);
    assert.ok(s.export >= 0 && s.export <= 100, `${s.code} export`);
    assert.ok(s.use > 4000 && s.use < 20000, `${s.code} use`);
    assert.ok(['humid', 'dryWest', 'arid'].includes(s.climate), `${s.code} climate`);
  }
});

test('every state has at least one bundled city, and cities are inside the US box', () => {
  for (const s of STATES) assert.ok(CITIES.some((c) => c.state === s.code), `${s.code} has no city`);
  for (const c of CITIES) { assert.ok(STATE_BY_CODE[c.state], c.name); assert.ok(c.lat > 18 && c.lat < 72 && c.lon < -65 && c.lon > -180, c.name); }
});

test('coordinate parsing', () => {
  assert.deepEqual(parseCoords('33.749, -84.388'), { lat: 33.749, lon: -84.388 });
  assert.deepEqual(parseCoords(' 33.749 -84.388 '), { lat: 33.749, lon: -84.388 });
  assert.deepEqual(parseCoords('33.749N 84.388W'), { lat: 33.749, lon: -84.388 });
  assert.equal(parseCoords('95, 10'), null);
  assert.equal(parseCoords('123 Main St'), null);
  assert.equal(parseCoords('Atlanta'), null);
});

test('city search handles name, "City, ST" and "City, State"', () => {
  assert.equal(findCities('atl')[0].name, 'Atlanta');
  assert.deepEqual(findCities('Portland, ME').map((c) => c.state), ['ME']);
  assert.deepEqual(findCities('portland, oregon').map((c) => c.state), ['OR']);
  assert.ok(findCities('springfield').length >= 3);
  assert.deepEqual(findCities('x'), []);
});

test('state guess from coordinates matches well-known places', () => {
  const known = [[33.80, -84.30, 'GA'], [34.1, -118.3, 'CA'], [40.7, -74.0, 'NY'], [47.6, -122.3, 'WA'], [29.7, -95.4, 'TX'], [44.9, -93.2, 'MN'], [21.3, -157.9, 'HI'], [39.7, -105.0, 'CO']];
  for (const [la, lo, st] of known) assert.equal(guessState(la, lo), st, `${la},${lo}`);
  assert.ok(nearestCity(33.749, -84.388).km < 1);
  assert.ok(Math.abs(haversineKm(0, 0, 0, 1) - 111.2) < 0.5);
});

test('geocoder parses a Nominatim reply (injected fetch) and falls back to the nearest state', async () => {
  const fake = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });
  const r = await geocodeAddress('1 Main St', fake([{ lat: '33.75', lon: '-84.39', display_name: '1, Main St, Atlanta, Fulton County, Georgia, USA', address: { 'ISO3166-2-lvl4': 'US-GA' } }]));
  assert.equal(r.state, 'GA'); assert.equal(r.lat, 33.75);
  const r2 = await geocodeAddress('x', fake([{ lat: '47.6', lon: '-122.3', display_name: 'Seattle', address: {} }]));
  assert.equal(r2.state, 'WA');
  await assert.rejects(geocodeAddress('x', fake([])), /not found/);
  await assert.rejects(geocodeAddress('x', fake({}, false)), /geocoder/);
  assert.equal(stateFromNominatim({ state: 'Texas' }), 'TX');
});

test('NREL response is validated before it is trusted', async () => {
  const fake = (body) => async () => ({ ok: true, status: 200, json: async () => body });
  const good = await fetchNrel(33, -84, fake({ outputs: { solrad_monthly: [2.4, 3.2, 4.3, 5.4, 6, 6.3, 6, 5.6, 4.7, 3.9, 2.8, 2.2] } }));
  assert.equal(good.ghi.length, 12);
  await assert.rejects(fetchNrel(33, -84, fake({ outputs: { solrad_monthly: [1, 2, 3] } })), /unexpected/);
  await assert.rejects(fetchNrel(33, -84, fake({ outputs: {} })), /unexpected/);
});

test('offline resource: annual mean matches the state value, and the seasonal pattern is sensible', () => {
  for (const s of STATES) {
    const c = [...CITIES].find((x) => x.state === s.code);
    const r = resourceFor(s.code, c.lat, c.lon);
    assert.ok(Math.abs(annualMean(r.ghi) - s.ghi) < 0.01, `${s.code}`);
    assert.ok(r.ghi[5] > r.ghi[11], `${s.code}: June should beat December`);
  }
  const sea = resourceFor('WA', 47.6, -122.3), atl = resourceFor('GA', 33.75, -84.39);
  assert.ok(sea.ghi[6] / sea.ghi[11] > atl.ghi[6] / atl.ghi[11], 'dry-summer Pacific NW has a stronger summer/winter contrast than the humid South-East');
});

test('yield is higher in Phoenix than Seattle for the same panel (resource drives the result)', () => {
  const run = (st, lat, lon) => { const r = resourceFor(st, lat, lon); return monthlyEnergy({ lat, lon, ghi: r.ghi, temps: r.temps, tilt: 25, azimuth: 180, kWp: 1 }).annual; };
  const phx = run('AZ', 33.45, -112.07), sea = run('WA', 47.6, -122.33), atl = run('GA', 33.75, -84.39);
  assert.ok(phx > atl && atl > sea, `${phx} ${atl} ${sea}`);
  assert.ok(phx > 1500 && phx < 2100, `phoenix ${phx}`);
  assert.ok(sea > 800 && sea < 1300, `seattle ${sea}`);
});
