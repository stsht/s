import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInquiryContact,
  formatBookingInquiryTelegramMessage,
} from '../../_worker.js';

test('normalizeInquiryContact formats Indonesian WhatsApp numbers and rejects invalid ones', () => {
  const local = normalizeInquiryContact('whatsapp', '0812-3456-7890');
  assert.equal(local.ok, true);
  assert.equal(local.channel, 'whatsapp');
  assert.equal(local.value, '6281234567890');
  assert.equal(local.url, 'https://wa.me/6281234567890');

  const intl = normalizeInquiryContact('whatsapp', '+65 9123 4567');
  assert.equal(intl.ok, true);
  assert.equal(intl.value, '6591234567');

  const short = normalizeInquiryContact('whatsapp', '08123');
  assert.equal(short.ok, false);
});

test('normalizeInquiryContact cleans Instagram handles and URLs', () => {
  const handle = normalizeInquiryContact('instagram', '@StarShots.ID');
  assert.equal(handle.ok, true);
  assert.equal(handle.value, 'starshots.id');
  assert.equal(handle.display, '@starshots.id');
  assert.equal(handle.url, 'https://instagram.com/starshots.id');

  const fromUrl = normalizeInquiryContact('instagram', 'https://www.instagram.com/clara_medan/?hl=en');
  assert.equal(fromUrl.ok, true);
  assert.equal(fromUrl.value, 'clara_medan');

  const bad = normalizeInquiryContact('instagram', 'bad..handle');
  assert.equal(bad.ok, false);
});

test('formatBookingInquiryTelegramMessage escapes HTML and builds clickable contact links', () => {
  const msg = formatBookingInquiryTelegramMessage({
    name: 'Clara & <Daniel>',
    occasion: 'Birthday & Family',
    eventDate: 'Oct 18, 2026 — Medan',
    contactChannel: 'whatsapp',
    contactDisplay: '+6281234567890',
    contactUrl: 'https://wa.me/6281234567890',
    notes: '1st birthday <afternoon>',
    origin: 'https://starshots.id',
  });
  assert.match(msg, /NEW BOOKING INQUIRY/);
  assert.match(msg, /Clara &amp; &lt;Daniel&gt;/);
  assert.match(msg, /https:\/\/wa\.me\/6281234567890/);
  assert.match(msg, /https:\/\/starshots\.id\/db/);
});
