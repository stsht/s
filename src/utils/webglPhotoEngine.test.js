import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HSL_CHANNELS,
  TONE_CURVE_PRESETS,
  buildToneCurveLut,
  createDefaultEditSettings,
  computeAutoWhiteBalanceFromPixels,
  isToneCurveActive,
  computeSkinMatchSettings,
  extractSkinStatsFromPixels,
  solveWhiteBalanceFromRgb,
  cloneEditSettings,
  hasActiveEdits,
  clampSliderValue,
  computeLrSliderTapValue,
} from './webglPhotoEngine.js';

test('createDefaultEditSettings initializes all tonal, WB, presence, and 8 HSL channels to 0', () => {
  const s = createDefaultEditSettings();
  assert.equal(s.exposure, 0);
  assert.equal(s.temp, 0);
  assert.equal(s.clarity, 0);
  assert.equal(Object.keys(s.hsl).length, HSL_CHANNELS.length);
  assert.equal(hasActiveEdits(s), false);
});

test('hasActiveEdits detects tonal and HSL edits accurately', () => {
  const s1 = createDefaultEditSettings();
  s1.highlights = -25;
  assert.equal(hasActiveEdits(s1), true);

  const s2 = createDefaultEditSettings();
  s2.hsl.orange.l = 10;
  assert.equal(hasActiveEdits(s2), true);
});

test('cloneEditSettings deep-clones settings including HSL without shared references', () => {
  const original = createDefaultEditSettings();
  original.temp = 15;
  original.hsl.orange.s = -10;
  const copy = cloneEditSettings(original);
  copy.hsl.orange.s = 25;
  assert.equal(original.hsl.orange.s, -10);
  assert.equal(copy.temp, 15);
});

test('computeLrSliderTapValue steps +5 on right tap/click and -5 on left tap/click (both touch and mouse)', () => {
  // Thumb at 0 (ratio 0.5) on -100..100 slider
  assert.equal(
    computeLrSliderTapValue({ currentValue: 0, tapRatio: 0.9, min: -100, max: 100, step: 1, tapStep: 5 }),
    5,
  );
  assert.equal(
    computeLrSliderTapValue({ currentValue: 0, tapRatio: 0.1, min: -100, max: 100, step: 1, tapStep: 5 }),
    -5,
  );
  // Stepping repeatedly from +20 to the right goes to +25, never jumps to 90
  assert.equal(
    computeLrSliderTapValue({ currentValue: 20, tapRatio: 0.95, min: -100, max: 100, step: 1, tapStep: 5 }),
    25,
  );
  // Clamps cleanly at max/min
  assert.equal(
    computeLrSliderTapValue({ currentValue: 98, tapRatio: 0.99, min: -100, max: 100, step: 1, tapStep: 5 }),
    100,
  );
  assert.equal(
    computeLrSliderTapValue({ currentValue: -98, tapRatio: 0.0, min: -100, max: 100, step: 1, tapStep: 5 }),
    -100,
  );
});

test('computeLrSliderTapValue handles decimal Exposure slider (+0.10 / -0.10)', () => {
  assert.equal(
    computeLrSliderTapValue({ currentValue: 0, tapRatio: 0.8, min: -4, max: 4, step: 0.05, tapStep: 0.1 }),
    0.1,
  );
  assert.equal(
    computeLrSliderTapValue({ currentValue: 0.1, tapRatio: 0.2, min: -4, max: 4, step: 0.05, tapStep: 0.1 }),
    0,
  );
  assert.equal(clampSliderValue(1.234, -4, 4, 0.05), 1.25);
});

test('buildToneCurveLut produces linear identity and smooth S-curve / Matte LUTs', () => {
  const linear = buildToneCurveLut([[0, 0], [255, 255]]);
  assert.equal(linear.length, 256);
  assert.equal(linear[0], 0);
  assert.equal(linear[128], 128);
  assert.equal(linear[255], 255);
  assert.equal(isToneCurveActive([[0, 0], [255, 255]]), false);

  const softS = TONE_CURVE_PRESETS.find((p) => p.id === 'soft-s');
  const sLut = buildToneCurveLut(softS.points);
  assert.equal(isToneCurveActive(softS.points), true);
  assert.ok(sLut[64] < 64, 'S-curve darkens shadows');
  assert.ok(sLut[192] > 192, 'S-curve brightens highlights');

  const matte = TONE_CURVE_PRESETS.find((p) => p.id === 'matte');
  const mLut = buildToneCurveLut(matte.points);
  assert.equal(mLut[0], 24, 'Matte lifts black floor to 24');

  const s = createDefaultEditSettings();
  s.toneCurve = softS.points;
  assert.equal(hasActiveEdits(s), true);
  const cloned = cloneEditSettings(s);
  cloned.toneCurve[1][1] = 10;
  assert.equal(s.toneCurve[1][1], 54, 'cloneEditSettings deep-clones toneCurve');
});

test('solveWhiteBalanceFromRgb and computeAutoWhiteBalanceFromPixels neutralize color casts accurately', () => {
  const neutral = solveWhiteBalanceFromRgb(180, 180, 180);
  assert.deepEqual(neutral, { temp: 0, tint: 0 });

  const warmCast = solveWhiteBalanceFromRgb(230, 200, 155);
  assert.ok(warmCast.temp < -20, 'Warm yellow cast requires negative (cooler) Temp');

  const coolCast = solveWhiteBalanceFromRgb(160, 195, 235);
  assert.ok(coolCast.temp > 20, 'Cool blue cast requires positive (warmer) Temp');

  const greenCast = solveWhiteBalanceFromRgb(175, 215, 175);
  assert.ok(greenCast.tint > 15, 'Green cast requires positive (magenta) Tint');

  // 4x4 synthetic warm indoor image
  const buf = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) {
    buf[i * 4] = 220;
    buf[i * 4 + 1] = 195;
    buf[i * 4 + 2] = 160;
    buf[i * 4 + 3] = 255;
  }
  const autoWb = computeAutoWhiteBalanceFromPixels(buf, 4, 4);
  assert.ok(autoWb.temp < -10, 'Auto WB cools down warm tungsten pixels');
});

test('extractSkinStatsFromPixels and computeSkinMatchSettings support Skin Only and Hybrid modes', () => {
  const mkSkinBuf = (r, g, b) => {
    const buf = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i += 1) {
      buf[i * 4] = r;
      buf[i * 4 + 1] = g;
      buf[i * 4 + 2] = b;
      buf[i * 4 + 3] = 255;
    }
    return buf;
  };
  const refStats = extractSkinStatsFromPixels(mkSkinBuf(224, 174, 146), 4, 4);
  const tgtStats = extractSkinStatsFromPixels(mkSkinBuf(195, 142, 118), 4, 4);
  assert.ok(refStats && tgtStats, 'Extracts skin stats from skin-toned pixels');

  const base = createDefaultEditSettings();
  const skinOnly = computeSkinMatchSettings(refStats, tgtStats, base, 'skin-only');
  assert.equal(skinOnly.exposure, 0, 'Skin Only keeps Exposure untouched');
  assert.equal(skinOnly.temp, 0, 'Skin Only keeps Temp untouched');
  assert.equal(skinOnly.tint, 0, 'Skin Only keeps Tint untouched');
  assert.ok(skinOnly.hsl.orange.l > 0, 'Skin Only lifts Orange Luminance to match brighter ref skin');

  const hybrid = computeSkinMatchSettings(refStats, tgtStats, base, 'hybrid');
  assert.ok(hybrid.exposure > 0, 'Hybrid gently lifts Exposure toward reference');
  assert.ok(hybrid.hsl.orange.l > 0, 'Hybrid also fine-tunes Orange Luminance');
});
