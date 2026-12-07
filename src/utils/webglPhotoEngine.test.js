import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HSL_CHANNELS,
  createDefaultEditSettings,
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
