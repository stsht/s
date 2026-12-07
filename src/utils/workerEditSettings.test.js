++ b/src/utils/workerEditSettings.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCullEditSettings } from '../../_worker.js';

test('sanitizeCullEditSettings returns null for null, empty, or all-zero default payloads', () => {
  assert.equal(sanitizeCullEditSettings(null), null);
  assert.equal(sanitizeCullEditSettings({}), null);
  assert.equal(
    sanitizeCullEditSettings({
      exposure: 0,
      contrast: 0,
      temp: 0,
      hsl: { orange: { h: 0, s: 0, l: 0 } },
    }),
    null,
  );
});

test('sanitizeCullEditSettings returns false for invalid non-object payloads', () => {
  assert.equal(sanitizeCullEditSettings('invalid'), false);
  assert.equal(sanitizeCullEditSettings(123), false);
  assert.equal(sanitizeCullEditSettings([]), false);
});

test('sanitizeCullEditSettings clamps tonal & HSL values, strips unknown keys, and compacts zeroes', () => {
  const result = sanitizeCullEditSettings({
    exposure: 9.5,
    contrast: -150,
    highlights: -25.4,
    shadows: 0,
    temp: 12,
    unknownHack: 'drop-me',
    hsl: {
      orange: { h: -6, s: -14, l: 180 },
      blue: { h: 0, s: 0, l: 0 },
      fakeColor: { h: 50, s: 50, l: 50 },
    },
  });

  assert.deepEqual(result, {
    exposure: 4,
    contrast: -100,
    highlights: -25,
    temp: 12,
    hsl: {
      orange: { h: -6, s: -14, l: 100 },
    },
  });
});