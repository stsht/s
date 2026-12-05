import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExtraPhotosWhatsAppUrl } from './printSelection.js';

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
