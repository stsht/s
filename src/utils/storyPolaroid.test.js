import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCoverCropRect, extractStoryDisplayName } from './storyPolaroid.js';

test('extractStoryDisplayName strips YYMMDD prefix and parenthetical venue/occasion', () => {
  assert.equal(extractStoryDisplayName('261030 Roselyn (Unico)'), 'Roselyn');
  assert.equal(extractStoryDisplayName('260601 Alexander Kiel Lynnard (1st Birthday)'), 'Alexander Kiel Lynnard');
  assert.equal(extractStoryDisplayName('Roselyn — 30 Oct 2026'), 'Roselyn');
  assert.equal(extractStoryDisplayName('TBA'), '');
});

test('computeCoverCropRect honors focalX and focalY percentages accurately', () => {
  // 1600x1600 square into 16:10 (1600x1000) -> 600px vertical slack
  const topCrop = computeCoverCropRect(1600, 1600, 160, 100, 50, 0);
  assert.equal(topCrop.sx, 0);
  assert.equal(topCrop.sy, 0);
  assert.equal(topCrop.sh, 1000);

  const bottomCrop = computeCoverCropRect(1600, 1600, 160, 100, 50, 100);
  assert.equal(bottomCrop.sy, 600);

  // Wide 2000x1000 into 1000x1000 -> 1000px horizontal slack
  const rightCrop = computeCoverCropRect(2000, 1000, 500, 500, 100, 50);
  assert.equal(rightCrop.sx, 1000);
  assert.equal(rightCrop.sw, 1000);
});
