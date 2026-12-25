import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInquiryContactLink,
  countNewInquiries,
  filterInquiries,
} from './inquiryHelpers.js';

test('buildInquiryContactLink creates WhatsApp and Instagram links properly', () => {
  const wa = buildInquiryContactLink({
    name: 'Clara',
    occasion: 'Birthday & Family',
    contact_channel: 'whatsapp',
    contact_value: '6281234567890',
  });
  assert.equal(wa.channel, 'whatsapp');
  assert.equal(wa.display, '+6281234567890');
  assert.match(wa.url, /^https:\/\/wa\.me\/6281234567890\?text=/);

  const ig = buildInquiryContactLink({
    name: 'Daniel',
    contact_channel: 'instagram',
    contact_value: 'daniel_mdn',
  });
  assert.equal(ig.channel, 'instagram');
  assert.equal(ig.display, '@daniel_mdn');
  assert.equal(ig.url, 'https://instagram.com/daniel_mdn');
});

test('filterInquiries hides spam from All and filters by status/query', () => {
  const rows = [
    { id: '1', name: 'Clara', occasion: 'Wedding', contact_value: '62812', status: 'new' },
    { id: '2', name: 'Budi', occasion: 'Birthday', contact_value: 'budi_ig', status: 'replied' },
    { id: '3', name: 'Bot', occasion: 'Other', contact_value: '0000', status: 'spam' },
  ];

  assert.equal(countNewInquiries(rows), 1);
  assert.deepEqual(filterInquiries(rows, { filter: 'all' }).map((r) => r.id), ['1', '2']);
  assert.deepEqual(filterInquiries(rows, { filter: 'spam' }).map((r) => r.id), ['3']);
  assert.deepEqual(filterInquiries(rows, { filter: 'all', query: 'budi' }).map((r) => r.id), ['2']);
});
