import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OFFLINE_MEDIA_CACHE_NAME,
  makePendingOpKey,
  mergePendingPatch,
  applyPendingOpsToPhotos,
} from './editOfflineStore.js';
import { cloneEditSettings, createDefaultEditSettings } from './webglPhotoEngine.js';

test('mergePendingPatch coalesces sequential offline edits without losing earlier fields', () => {
  const step1 = mergePendingPatch(null, { status: 'picked', rating: 4 });
  const step2 = mergePendingPatch(step1, { editSettings: { exposure: 0.45, temp: 8 } });
  const step3 = mergePendingPatch(step2, { rating: 5, colorLabel: 'yellow' });

  assert.equal(step3.status, 'picked');
  assert.equal(step3.rating, 5);
  assert.equal(step3.colorLabel, 'yellow');
  assert.deepEqual(step3.editSettings, { exposure: 0.45, temp: 8 });
  assert.equal(makePendingOpKey('sess-1', 'photo-9'), 'sess-1:photo-9');
});

test('applyPendingOpsToPhotos overlays queued offline status, rating, and settings onto cloud photos', () => {
  const basePhotos = [
    {
      id: 'p1',
      name: 'IMG_001.JPG',
      flag: 'unflagged',
      rating: 0,
      colorLabel: null,
      settings: createDefaultEditSettings(),
    },
    {
      id: 'p2',
      name: 'IMG_002.JPG',
      flag: 'picked',
      rating: 3,
      colorLabel: null,
      settings: createDefaultEditSettings(),
    },
  ];

  const pendingOps = [
    {
      key: 's1:p1',
      sessionId: 's1',
      photoId: 'p1',
      payload: {
        status: 'picked',
        rating: 5,
        editSettings: { exposure: 0.6, contrast: 12 },
      },
    },
  ];

  const merged = applyPendingOpsToPhotos(basePhotos, pendingOps, cloneEditSettings);
  assert.equal(merged[0].flag, 'picked');
  assert.equal(merged[0].rating, 5);
  assert.equal(merged[0].settings.exposure, 0.6);
  assert.equal(merged[0].settings.contrast, 12);
  // Untouched photo remains unchanged
  assert.equal(merged[1].flag, 'picked');
  assert.equal(merged[1].rating, 3);
  assert.equal(merged[1].settings.exposure, 0);
});

test('sw.js serves offline media cache only for /api/cull-photo-image and keeps other /api/ network-only', () => {
  const sw = readFileSync(resolve(process.cwd(), 'sw.js'), 'utf8');
  assert.equal(sw.includes(OFFLINE_MEDIA_CACHE_NAME), true, 'sw.js must reference OFFLINE_MEDIA_CACHE_NAME');
  assert.equal(sw.includes("url.pathname === '/api/cull-photo-image'"), true, 'sw.js must match /api/cull-photo-image');
  assert.equal(sw.includes("url.pathname.startsWith('/api/')"), true, 'sw.js must keep other /api/ routes network-only');
});
