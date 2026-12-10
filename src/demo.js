// Photo-like synthetic fisheye images for the in-app demo and for tests.
import { pixelToAzEl } from './sky.js';
import { mod } from './solar.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/**
 * Photo-like synthetic fisheye: sky gradient at an exposure level, cloud mottling, vignette, sensor noise,
 * leafy (speckled) obstruction edges, black border. obstacles: [{az0, az1, el}].
 */
export function realisticFisheye(size, obstacles, { skyLevel = 200, noise = 7, vignette = 0.18, seed = 1, fov = 180, projection = 'equidistant', heading = 0, blueSky = true, leafy = true } = {}) {
  const w = size, h = size, r = size / 2, rand = rng(seed), data = new Uint8ClampedArray(w * h * 4);
  const phase = [rand() * 6, rand() * 6, rand() * 6];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, dx = x + 0.5 - r, dy = y + 0.5 - r, p = pixelToAzEl(dx, dy, r, { fov, projection, heading });
    let c = [0, 0, 0];
    if (p && p.el >= 0) {
      const edge = (o) => { const a = mod(p.az - o.az0, 360), span = mod(o.az1 - o.az0, 360); return a <= span ? o.el - p.el : -99; };
      const dEdge = Math.max(...obstacles.map(edge), -99);
      const speck = leafy ? (rand() - 0.5) * 7 : 0; // leaf gaps: fuzzy boundary of a few degrees
      const blocked = dEdge + speck > 0;
      const cloud = 1 + 0.07 * Math.sin(dx / 17 + phase[0]) * Math.cos(dy / 23 + phase[1]) + 0.05 * Math.sin((dx + dy) / 31 + phase[2]);
      const vig = 1 - vignette * (Math.hypot(dx, dy) / r) ** 2;
      if (blocked) { const v = 38 * vig; c = [v * 0.6, v * 1.0, v * 0.55]; }
      else {
        const z = (90 - p.el) / 90, k = (skyLevel / 255) * cloud * vig;
        c = blueSky ? [(150 + 40 * (1 - z)) * k, (190 + 30 * (1 - z)) * k, 245 * k] : [235 * k, 238 * k, 242 * k];
      }
      c = c.map((v) => v + (rand() - 0.5) * 2 * noise);
    }
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  }
  return { data, w, h };
}
