import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExtraPhotosWhatsAppUrl,
  clampComparePair,
  getPrintSubmitQuotaState,
  pickCompareSlotIndex,
  resolveInitialComparePair,
  stepCompareIndex,
} from './printSelection.js';

test('buildExtraPhotosWhatsAppUrl formats wa.me link with client, folder, and quota', () => {
  const url = buildExtraPhotosWhatsAppUrl({
    whatsapp: '6282260882006',
    clientTitle: 'Ms.',
    clientName: 'Jane Doe',
    folderName: '2026.12.05 - Jane Wedding',
    printLimit: 20,
    selectedCount: 20,
  });

  assert.ok(url.startsWith('https://wa.me/6282260882006?text='));
  const decoded = decodeURIComponent(url.split('?text=')[1]);
  assert.match(decoded, /request extra photos/i);
  assert.match(decoded, /Client: Ms\. Jane Doe/);
  assert.match(decoded, /Event \/ Folder: 2026\.12\.05 - Jane Wedding/);
  assert.match(decoded, /Current Quota: 20 photos/);
});

test('buildExtraPhotosWhatsAppUrl handles missing quota and strips non-digits from phone', () => {
  const url = buildExtraPhotosWhatsAppUrl({
    whatsapp: '+62 822-6088-2006',
    clientName: 'Andy & Bella',
    folderName: '2026.12.05 - Prewedding',
    printLimit: null,
    selectedCount: 1,
  });

  assert.ok(url.startsWith('https://wa.me/6282260882006?text='));
  const decoded = decodeURIComponent(url.split('?text=')[1]);
  assert.match(decoded, /Client: Andy & Bella/);
  assert.match(decoded, /Event \/ Folder: 2026\.12\.05 - Prewedding/);
  assert.match(decoded, /Current Selection: 1 photo$/);
  assert.doesNotMatch(decoded, /Current Quota:/);
});

test('buildExtraPhotosWhatsAppUrl returns empty string when whatsapp is empty', () => {
  assert.equal(buildExtraPhotosWhatsAppUrl({ whatsapp: '' }), '');
});


test('getPrintSubmitQuotaState detects under-quota selections accurately', () => {
  assert.deepEqual(getPrintSubmitQuotaState(12, 20), {
    selected: 12,
    limit: 20,
    remaining: 8,
    isUnderQuota: true,
  });
  assert.deepEqual(getPrintSubmitQuotaState(20, 20), {
    selected: 20,
    limit: 20,
    remaining: 0,
    isUnderQuota: false,
  });
  assert.deepEqual(getPrintSubmitQuotaState(5, null), {
    selected: 5,
    limit: null,
    remaining: 0,
    isUnderQuota: false,
  });
});

test('resolveInitialComparePair pairs anchor with next photo or previous at end', () => {
  assert.deepEqual(resolveInitialComparePair(10, 0), [0, 1]);
  assert.deepEqual(resolveInitialComparePair(10, 4), [4, 5]);
  assert.deepEqual(resolveInitialComparePair(10, 9), [8, 9]);
  assert.deepEqual(resolveInitialComparePair(2, 1), [0, 1]);
  assert.deepEqual(resolveInitialComparePair(1, 0), [0, 0]);
});

test('clampComparePair guarantees two distinct valid indices when total >= 2', () => {
  assert.deepEqual(clampComparePair([2, 2], 5), [2, 3]);
  assert.deepEqual(clampComparePair([9, 9], 5), [4, 3]);
  assert.deepEqual(clampComparePair([-3, 8], 5), [0, 4]);
  assert.deepEqual(clampComparePair([0, 1], 1), [0, 0]);
});

test('stepCompareIndex skips the other pane index and respects bounds', () => {
  // Total 5: indices 0..4. Pane A = 1, Pane B = 2.
  assert.equal(stepCompareIndex(2, -1, 5, 1), 0); // skips A=1 -> lands on 0
  assert.equal(stepCompareIndex(1, 1, 5, 2), 3);  // skips B=2 -> lands on 3
  assert.equal(stepCompareIndex(1, -1, 5, 0), 1); // cannot skip past 0 -> stays at 1
  assert.equal(stepCompareIndex(3, 1, 5, 4), 3);  // cannot skip past 4 -> stays at 3
  assert.equal(stepCompareIndex(0, 1, 2, 1), 0);  // only 2 photos -> cannot move A past B
});

test('pickCompareSlotIndex assigns target or swaps when picking the other pane photo', () => {
  assert.deepEqual(pickCompareSlotIndex([1, 4], 0, 7, 10), [7, 4]);
  assert.deepEqual(pickCompareSlotIndex([1, 4], 1, 8, 10), [1, 8]);
  // Picking the photo already shown in the other pane swaps A and B cleanly
  assert.deepEqual(pickCompareSlotIndex([1, 4], 0, 4, 10), [4, 1]);
  assert.deepEqual(pickCompareSlotIndex([1, 4], 1, 1, 10), [4, 1]);
});
