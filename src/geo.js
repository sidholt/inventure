// Location helpers: parse coordinates, search the bundled city list, find the state for a point, and (when the network
// allows it) geocode an address and fetch NREL monthly sunshine. The online calls take an injectable `fetchImpl` so they
// can be tested, and every one of them fails soft: callers fall back to the offline path.
import { CITIES } from './data/cities.js';
import { STATE_BY_CODE, STATE_BY_NAME } from './data/states.js';

const D2R = Math.PI / 180;

export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * D2R, dLon = (lon2 - lon1) * D2R;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** "33.749, -84.388" (also "33.749 -84.388", or "33.749N 84.388W") -> {lat, lon} or null. */
export function parseCoords(text) {
  const s = String(text).trim().replace(/°/g, '');
  const m = s.match(/^(-?\d{1,2}(?:\.\d+)?)\s*([NS])?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*([EW])?$/i);
  if (!m) return null;
  let lat = +m[1], lon = +m[3];
  if (m[2]?.toUpperCase() === 'S') lat = -Math.abs(lat);
  if (m[4]?.toUpperCase() === 'W') lon = -Math.abs(lon);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return { lat, lon };
}

/** Nearest bundled city to a point (its state is used as the state guess). */
export function nearestCity(lat, lon) {
  let best = null, bd = Infinity;
  for (const c of CITIES) { const d = haversineKm(lat, lon, c.lat, c.lon); if (d < bd) { bd = d; best = c; } }
  return { city: best, km: bd };
}
export const guessState = (lat, lon) => nearestCity(lat, lon).city.state;

/** Case-insensitive search of "City, ST" / "City" / "City, State name". */
export function findCities(query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const [namePart, statePart] = q.split(',').map((x) => x.trim());
  const stateCode = statePart && (STATE_BY_CODE[statePart.toUpperCase()]?.code ?? STATE_BY_NAME[statePart]?.code);
  const scored = [];
  for (const c of CITIES) {
    const n = c.name.toLowerCase();
    if (stateCode && c.state !== stateCode) continue;
    if (statePart && !stateCode && !STATE_BY_CODE[c.state].name.toLowerCase().startsWith(statePart)) continue;
    const s = n === namePart ? 0 : n.startsWith(namePart) ? 1 : n.includes(namePart) ? 2 : -1;
    if (s >= 0) scored.push([s, c]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, limit).map(([, c]) => c);
}
export const cityLabel = (c) => `${c.name}, ${c.state}`;

export function stateFromNominatim(address = {}) {
  const iso = address['ISO3166-2-lvl4'];
  if (iso && iso.startsWith('US-') && STATE_BY_CODE[iso.slice(3)]) return iso.slice(3);
  return STATE_BY_NAME[(address.state || '').toLowerCase()]?.code ?? null;
}

/** Geocode a street address via OpenStreetMap Nominatim. Resolves to {lat, lon, state, label} or throws. */
export async function geocodeAddress(query, fetchImpl = fetch) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`;
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`geocoder ${res.status}`);
  const hits = await res.json();
  if (!hits.length) throw new Error('not found');
  const h = hits[0], lat = +h.lat, lon = +h.lon;
  return { lat, lon, state: stateFromNominatim(h.address) ?? guessState(lat, lon), label: (h.display_name || query).split(',').slice(0, 3).join(',').trim() };
}

/** Monthly mean daily GHI (kWh/m2/day) from NREL PVWatts v8 (a horizontal 1 kW array reports horizontal irradiance). */
export async function fetchNrel(lat, lon, fetchImpl = fetch, apiKey = 'DEMO_KEY') {
  const url = `https://developer.nrel.gov/api/pvwatts/v8.json?api_key=${apiKey}&lat=${lat}&lon=${lon}&system_capacity=1&module_type=0&losses=14&array_type=0&tilt=0&azimuth=180&timeframe=monthly`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`nrel ${res.status}`);
  const j = await res.json(), ghi = j?.outputs?.solrad_monthly;
  if (!Array.isArray(ghi) || ghi.length !== 12 || ghi.some((v) => !(v > 0 && v < 12))) throw new Error('nrel: unexpected response');
  return { ghi, source: 'NREL PVWatts' };
}
