// Fisheye sky photo -> obstruction mask. All functions are pure (RGBA arrays in, numbers out)
// so they run identically in the browser and in Node tests.
import { mod } from './solar.js';

export const AZ_BINS = 72; // 5 deg
export const EL_BINS = 18; // 5 deg
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/**
 * Pixel -> sky direction.
 * Convention: lens pointing UP, image top toward compass `heading`. Looking up, east is on the image LEFT
 * (like a sky chart), so azimuth = heading - theta, theta = clockwise angle from image-top.
 * `mirror:false` flips this for cameras that produce a mirrored image.
 * `fov` is the full field of view across the image circle (180 for a true hemisphere; many clip-ons are 190-235).
 * Pixels beyond the horizon (el < 0) are returned with negative elevation and ignored by callers.
 */
export function pixelToAzEl(dx, dy, r, { heading = 0, projection = 'equidistant', fov = 180, mirror = true } = {}) {
  const rho = Math.hypot(dx, dy) / r;
  if (rho > 1) return null;
  const half = (fov / 2) * D2R;
  const zen = projection === 'equisolid' ? 2 * Math.asin(Math.min(1, rho * Math.sin(half / 2))) * R2D : rho * half * R2D;
  const theta = Math.atan2(dx, -dy) * R2D;
  return { az: mod(mirror ? heading - theta : heading + theta, 360), el: 90 - zen };
}

/** Find the fisheye disc: extent of non-black rows/columns, else a centred circle. */
export function detectCircle(rgba, w, h) {
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (rgba[i] + rgba[i + 1] + rgba[i + 2] > 48) { rows[y]++; cols[x]++; }
    }
  }
  const first = (a, min) => a.findIndex((v) => v >= min);
  const last = (a, min) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= min) return i; return -1; };
  const x0 = first(cols, 3), x1 = last(cols, 3), y0 = first(rows, 3), y1 = last(rows, 3);
  const bw = x1 - x0, bh = y1 - y0;
  const full = x0 <= 2 && y0 <= 2 && x1 >= w - 3 && y1 >= h - 3; // no black border: disc fills/cropped by frame
  if (x1 < 0 || full || bw < w * 0.3 || bh < h * 0.3) return { cx: w / 2, cy: h / 2, r: Math.min(w, h) / 2 };
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.min(bw, bh) / 2 };
}

/** Per-pixel azimuth/elevation bin index (-1 outside the lens circle or below the horizon). Cache it while geometry is unchanged. */
export function binMap(w, h, opts = {}) {
  const { cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 } = opts;
  const map = new Int16Array(w * h).fill(-1);
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const p = pixelToAzEl(x + 0.5 - cx, y + 0.5 - cy, r, opts);
    if (p && p.el >= 0) map[y * w + x] = Math.min(AZ_BINS - 1, (p.az / 5) | 0) * EL_BINS + Math.min(EL_BINS - 1, (p.el / 5) | 0);
  }
  return map;
}

/**
 * Classify each pixel inside the lens circle as sky (1) or obstruction (0).
 * Adaptive: Otsu threshold on the blue channel (the standard in canopy photography) so it follows the photo's exposure,
 * plus a rule that clearly blue pixels are sky. `sensitivity` shifts the threshold (+ = more obstruction).
 * `overrides` (Uint8Array w*h): 1 = force sky, 2 = force obstruction (manual painting).
 */
export function classifySky(rgba, w, h, opts = {}) {
  const { cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2, sensitivity = 0, overrides = null } = opts;
  const bits = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  let n = 0, saturated = 0;
  const map = opts.map || binMap(w, h, opts);
  const valid = (x, y) => map[y * w + x] >= 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!valid(x, y)) continue;
    const i = (y * w + x) * 4;
    hist[rgba[i + 2]]++; n++;
    if (rgba[i] > 248 && rgba[i + 1] > 248 && rgba[i + 2] > 248) saturated++;
  }
  // Otsu
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let wB = 0, sumB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  const mean = n ? sum / n : 0;
  let varT = 0; for (let t = 0; t < 256; t++) varT += hist[t] * (t - mean) ** 2;
  const separability = varT > 0 ? Math.min(1, best / (n * varT)) : 0; // 0..1: how two-class the photo is
  let loSum = 0, loN = 0, hiSum = 0, hiN = 0;
  for (let t = 0; t < 256; t++) { if (t <= thr) { loSum += t * hist[t]; loN += hist[t]; } else { hiSum += t * hist[t]; hiN += hist[t]; } }
  const gap = loN && hiN ? hiSum / hiN - loSum / loN : 0;
  const uniform = gap < 40; // no distinct sky/obstruction classes: treat as all sky (bright) or all blocked (dark)
  const t = Math.max(0, Math.min(255, thr + sensitivity));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (!valid(x, y)) continue;
    const k = y * w + x, i = k * 4, R = rgba[i], G = rgba[i + 1], B = rgba[i + 2];
    const blueSky = B > R + 35 && B > G && B > 90;
    bits[k] = uniform ? (mean > 110 ? 1 : 0) : (B > t || blueSky ? 1 : 0);
    if (overrides && overrides[k]) bits[k] = overrides[k] === 1 ? 1 : 0;
  }
  return { bits, threshold: t, otsu: thr, separability, uniform, saturated: n ? saturated / n : 0, valid: n };
}

/** Bin a sky/obstruction bitmap into the azimuth/elevation sky-fraction grid. */
export function maskFromBits(bits, w, h, opts = {}) {
  const sky = new Float32Array(AZ_BINS * EL_BINS), tot = new Float32Array(AZ_BINS * EL_BINS);
  const map = opts.map || binMap(w, h, opts);
  for (let k = 0; k < map.length; k++) { const b = map[k]; if (b >= 0) { tot[b]++; sky[b] += bits[k]; } }
  const frac = new Float32Array(AZ_BINS * EL_BINS);
  let unknown = 0;
  for (let k = 0; k < frac.length; k++) frac[k] = tot[k] ? sky[k] / tot[k] : -1;
  for (let k = 0; k < frac.length; k++) {
    if (frac[k] >= 0) continue; // no pixels (cropped frame / beyond lens FOV): borrow from neighbours, else assume open
    unknown++;
    const a = (k / EL_BINS) | 0, e = k % EL_BINS;
    const nb = [frac[((a + 1) % AZ_BINS) * EL_BINS + e], frac[((a + AZ_BINS - 1) % AZ_BINS) * EL_BINS + e]].filter((v) => v >= 0);
    frac[k] = nb.length ? nb.reduce((s, v) => s + v, 0) / nb.length : 1;
  }
  return { frac, measured: true, unknownFrac: unknown / frac.length };
}

/** Full pipeline: RGBA fisheye image -> mask with quality diagnostics. */
export function buildSkyMask(rgba, w, h, opts = {}) {
  const c = classifySky(rgba, w, h, opts);
  const m = maskFromBits(c.bits, w, h, opts);
  const { cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 } = opts;
  m.quality = {
    threshold: c.threshold, separability: c.separability, uniform: c.uniform, saturated: c.saturated,
    unknownFrac: m.unknownFrac, clipped: cx - r < -2 || cy - r < -2 || cx + r > w + 2 || cy + r > h + 2,
  };
  m.bits = c.bits;
  return m;
}

export function openMask() {
  return { frac: new Float32Array(AZ_BINS * EL_BINS).fill(1), measured: false };
}

/** Beam transmission toward (az, el): 0 blocked .. 1 clear. */
export function maskTransmission(mask, az, el) {
  if (el <= 0) return 0;
  const a = Math.min(AZ_BINS - 1, (mod(az, 360) / 5) | 0);
  const e = Math.min(EL_BINS - 1, (el / 5) | 0);
  return mask.frac[a * EL_BINS + e];
}

/** Horizon elevation (deg) per 5-degree azimuth bin: lowest elevation above which the sky is >= `cutoff` clear to the zenith. */
export function horizonProfile(mask, cutoff = 0.5) {
  const out = new Float32Array(AZ_BINS);
  for (let a = 0; a < AZ_BINS; a++) {
    let e = EL_BINS;
    while (e > 0 && mask.frac[a * EL_BINS + e - 1] >= cutoff) e--;
    out[a] = e * 5;
  }
  return out;
}

/** Share of sky seen by a plane, relative to an unobstructed sky (cosine-weighted). */
export function diffuseFactor(mask, tiltDeg, panelAz) {
  const t = tiltDeg * D2R;
  const nx = Math.sin(t) * Math.sin(panelAz * D2R), ny = Math.sin(t) * Math.cos(panelAz * D2R), nz = Math.cos(t);
  let seen = 0, open = 0;
  for (let a = 0; a < AZ_BINS; a++) {
    for (let e = 0; e < EL_BINS; e++) {
      const az = (a + 0.5) * 5 * D2R, el = (e + 0.5) * 5 * D2R;
      const c = Math.cos(el) * Math.sin(az) * nx + Math.cos(el) * Math.cos(az) * ny + Math.sin(el) * nz;
      if (c <= 0) continue;
      const wgt = c * Math.cos(el); // solid angle ~ cos(el)
      open += wgt;
      seen += wgt * mask.frac[a * EL_BINS + e];
    }
  }
  return open > 0 ? seen / open : 1;
}

/** Fraction of the whole sky dome that is visible (sky view factor, cosine-weighted). */
export function skyViewFactor(mask) {
  return diffuseFactor(mask, 0, 180);
}

/** Synthetic fisheye photo for demos and tests. obstacles: [{az0, az1, el}] (az ranges in degrees). */
export function syntheticFisheye(size, obstacles, opts = {}) {
  const w = size, h = size, r = size / 2;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const p = pixelToAzEl(x + 0.5 - r, y + 0.5 - r, r, opts);
      let c = [0, 0, 0];
      if (p && p.el >= 0) {
        const blocked = obstacles.some((o) => {
          const a = mod(p.az - o.az0, 360), span = mod(o.az1 - o.az0, 360);
          return a <= span && p.el < o.el;
        });
        c = blocked ? [28, 52, 30] : [120, 175, 235];
      }
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  return { data, w, h };
}
