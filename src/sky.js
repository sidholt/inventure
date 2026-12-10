// Fisheye sky photo -> obstruction mask. All functions are pure (RGBA arrays in, numbers out)
// so they run identically in the browser and in Node tests.
import { mod } from './solar.js';

export const AZ_BINS = 72; // 5 deg
export const EL_BINS = 18; // 5 deg
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/**
 * Convention: photo taken with the lens pointing UP, image top toward compass `heading`.
 * Looking up, east is on the image LEFT (like a sky chart), so azimuth = heading - theta,
 * where theta is the clockwise angle from image-top. `mirror:false` flips this for cameras that
 * produce a mirrored image.
 */
export function pixelToAzEl(dx, dy, r, { heading = 0, projection = 'equidistant', mirror = true } = {}) {
  const rho = Math.hypot(dx, dy) / r;
  if (rho > 1) return null;
  const zen = projection === 'equisolid' ? 2 * Math.asin(Math.min(1, rho * Math.SQRT1_2)) * R2D : rho * 90;
  const theta = Math.atan2(dx, -dy) * R2D;
  const az = mod(mirror ? heading - theta : heading + theta, 360);
  return { az, el: 90 - zen };
}

/** Find the fisheye circle: bounding box of non-black pixels, else centred circle. */
export function detectCircle(rgba, w, h) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (rgba[i] + rgba[i + 1] + rgba[i + 2] > 36) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  const bw = x1 - x0, bh = y1 - y0;
  const touchesAll = x0 <= 4 && y0 <= 4 && x1 >= w - 6 && y1 >= h - 6;
  if (x1 < 0 || touchesAll || bw < w * 0.3) {
    return { cx: w / 2, cy: h / 2, r: Math.min(w, h) / 2 };
  }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.min(bw, bh) / 2 };
}

export function isSky(r, g, b, threshold = 170) {
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const blueSky = b > r + 18 && b >= g - 8 && lum > 70;
  return blueSky || lum > threshold;
}

/** Build the sky-fraction grid [az][el] from an RGBA fisheye image. */
export function buildSkyMask(rgba, w, h, opts = {}) {
  const { cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2, threshold = 170 } = opts;
  const sky = new Float32Array(AZ_BINS * EL_BINS);
  const tot = new Float32Array(AZ_BINS * EL_BINS);
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = pixelToAzEl(x + 0.5 - cx, y + 0.5 - cy, r, opts);
      if (!p || p.el < 0) continue;
      const k = Math.min(AZ_BINS - 1, (p.az / 5) | 0) * EL_BINS + Math.min(EL_BINS - 1, (p.el / 5) | 0);
      const i = (y * w + x) * 4;
      tot[k]++;
      if (isSky(rgba[i], rgba[i + 1], rgba[i + 2], threshold)) sky[k]++;
    }
  }
  const frac = new Float32Array(AZ_BINS * EL_BINS);
  for (let k = 0; k < frac.length; k++) frac[k] = tot[k] ? sky[k] / tot[k] : -1;
  for (let k = 0; k < frac.length; k++) {
    if (frac[k] >= 0) continue; // empty bin: borrow from neighbouring azimuth, else assume open
    const a = (k / EL_BINS) | 0, e = k % EL_BINS;
    const nb = [frac[((a + 1) % AZ_BINS) * EL_BINS + e], frac[((a + AZ_BINS - 1) % AZ_BINS) * EL_BINS + e]].filter((v) => v >= 0);
    frac[k] = nb.length ? nb.reduce((s, v) => s + v, 0) / nb.length : 1;
  }
  return { frac, measured: true };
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

/** Share of sky seen by a plane, relative to an unobstructed sky (cosine-weighted). */
export function diffuseFactor(mask, tiltDeg, panelAz) {
  const t = tiltDeg * D2R;
  const nx = Math.sin(t) * Math.sin(panelAz * D2R), ny = Math.sin(t) * Math.cos(panelAz * D2R), nz = Math.cos(t);
  let seen = 0, open = 0;
  for (let a = 0; a < AZ_BINS; a++) {
    for (let e = 0; e < EL_BINS; e++) {
      const az = (a + 0.5) * 5 * D2R, el = (e + 0.5) * 5 * D2R;
      const dir = [Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)];
      const c = dir[0] * nx + dir[1] * ny + dir[2] * nz;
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
      if (p) {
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
