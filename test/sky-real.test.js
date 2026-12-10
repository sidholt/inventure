import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePng, realisticFisheye } from './helpers.js';
import { detectCircle, buildSkyMask, classifySky, maskTransmission, skyViewFactor, horizonProfile, AZ_BINS } from '../src/sky.js';
import { monthlyEnergy, monthlyTemps, PRESETS } from '../src/yield.js';

const A = PRESETS.atlanta;
const base = { lat: A.lat, lon: A.lon, ghi: A.ghi, temps: monthlyTemps(A.lat, A.tAnnual, A.tAmp), kWp: 1, tilt: 25, azimuth: 180 };

// ---- real photograph (redwood canopy, overcast; CC BY 2.5, see fixtures/README.md) ----
test('real canopy photo: circle found, sky view factor plausible, structure recovered', () => {
  const img = decodePng(new URL('./fixtures/canopy-redwood.png', import.meta.url).pathname);
  const c = detectCircle(img.data, img.w, img.h);
  assert.ok(Math.abs(c.cx - 150) < 6 && Math.abs(c.cy - 150) < 6 && c.r > 140 && c.r < 155, JSON.stringify(c));
  const m = buildSkyMask(img.data, img.w, img.h, c);
  const svf = skyViewFactor(m);
  assert.ok(svf > 0.2 && svf < 0.4, `svf ${svf}`);
  assert.equal(m.quality.uniform, false);
  assert.ok(m.quality.separability > 0.5, `separability ${m.quality.separability}`);
  assert.equal(m.quality.clipped, false);
  // overhead is more open than the horizon in a dense canopy
  let zen = 0, hor = 0, nz = 0, nh = 0;
  for (let a = 0; a < AZ_BINS; a++) { zen += m.frac[a * 18 + 16] + m.frac[a * 18 + 17]; nz += 2; hor += m.frac[a * 18] + m.frac[a * 18 + 1]; nh += 2; }
  assert.ok(zen / nz > hor / nh + 0.1, `zenith ${zen / nz} horizon ${hor / nh}`);
  // the hemisphere is mostly blocked low down: median horizon above 40 deg
  const hp = [...horizonProfile(m)].sort((a, b) => a - b);
  assert.ok(hp[36] >= 40, `median horizon ${hp[36]}`);
});

test('real canopy photo: dense canopy produces a large shading loss', () => {
  const img = decodePng(new URL('./fixtures/canopy-redwood.png', import.meta.url).pathname);
  const m = buildSkyMask(img.data, img.w, img.h, detectCircle(img.data, img.w, img.h));
  const open = monthlyEnergy(base).annual, shaded = monthlyEnergy({ ...base, mask: m }).annual;
  assert.ok(shaded < open * 0.5, `shaded ${shaded} vs open ${open}`);
});

// ---- photo-like synthetic images: exposure / noise / leafiness robustness ----
const OB = [{ az0: 150, az1: 230, el: 40 }];
const checkMask = (m) => {
  assert.ok(maskTransmission(m, 190, 12) < 0.15, 'blocked sector must be blocked');
  assert.ok(maskTransmission(m, 190, 65) > 0.85, 'sky above the obstacle must be clear');
  assert.ok(maskTransmission(m, 20, 12) > 0.85, 'unobstructed azimuth must be clear');
};

for (const level of [90, 130, 200, 250]) {
  test(`adaptive threshold works at sky exposure level ${level}`, () => {
    const img = realisticFisheye(360, OB, { skyLevel: level, seed: level });
    checkMask(buildSkyMask(img.data, img.w, img.h, detectCircle(img.data, 360, 360)));
  });
}

test('overcast white sky (no blue) works', () => {
  const img = realisticFisheye(360, OB, { blueSky: false, skyLevel: 215, seed: 9 });
  checkMask(buildSkyMask(img.data, 360, 360, detectCircle(img.data, 360, 360)));
});

test('a completely open noisy sky yields no phantom obstructions', () => {
  const img = realisticFisheye(360, [], { skyLevel: 190, seed: 3 });
  const m = buildSkyMask(img.data, 360, 360, detectCircle(img.data, 360, 360));
  assert.equal(m.quality.uniform, true);
  assert.ok(skyViewFactor(m) > 0.98, `svf ${skyViewFactor(m)}`);
});

test('lens cap / dark photo is reported, not turned into open sky', () => {
  const dark = realisticFisheye(300, [{ az0: 0, az1: 359.9, el: 90 }], { seed: 5 });
  const m = buildSkyMask(dark.data, 300, 300, detectCircle(dark.data, 300, 300));
  assert.ok(skyViewFactor(m) < 0.05);
});

test('wide (220 deg) lens: elevations map through the FOV', () => {
  const img = realisticFisheye(400, [{ az0: 0, az1: 359.9, el: 20 }], { fov: 220, seed: 4, leafy: false });
  const wrong = buildSkyMask(img.data, 400, 400, { cx: 200, cy: 200, r: 200, fov: 180 });
  const right = buildSkyMask(img.data, 400, 400, { cx: 200, cy: 200, r: 200, fov: 220 });
  const hp = (m) => [...horizonProfile(m)].reduce((a, v) => a + v, 0) / 72;
  assert.ok(Math.abs(hp(right) - 20) <= 5, `fov 220 horizon ${hp(right)}`);
  assert.ok(Math.abs(hp(wrong) - 20) > 5, 'assuming 180 deg should visibly distort it');
});

test('sensitivity shifts the threshold; overrides win', () => {
  const img = realisticFisheye(300, OB, { seed: 2 });
  const o = detectCircle(img.data, 300, 300);
  const lo = classifySky(img.data, 300, 300, { ...o, sensitivity: -60 }), hi = classifySky(img.data, 300, 300, { ...o, sensitivity: 60 });
  const count = (b) => b.reduce((a, v) => a + v, 0);
  assert.ok(count(lo.bits) >= count(hi.bits));
  const ov = new Uint8Array(300 * 300).fill(2);
  assert.equal(count(classifySky(img.data, 300, 300, { ...o, overrides: ov }).bits), 0);
});

test('cropped frame is flagged', () => {
  const img = realisticFisheye(300, OB, { seed: 6 });
  const m = buildSkyMask(img.data, 300, 300, { cx: 150, cy: 150, r: 190 });
  assert.equal(m.quality.clipped, true);
});
