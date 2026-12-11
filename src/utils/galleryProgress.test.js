import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RECENT_GALLERIES_STORAGE_KEY,
  getTodayInTimeZone,
  parseEditorialFolderTitle,
  diffCalendarDays,
  getEventCountdown,
  buildGalleryProgress,
  buildEventCalendarIcs,
  normalizeRecentGalleryCode,
  sanitizeRecentGalleries,
  upsertRecentGallery,
  removeRecentGallery,
  saveRecentGallery,
  shouldPrioritizeGalleryFirst,
  getDeliverySectionCopy,
} from './galleryProgress.js';

test('getTodayInTimeZone computes exact Asia/Jakarta (WIB) date across UTC midnight boundary', () => {
  // 16:59:59 UTC = 23:59:59 WIB (same date)
  assert.equal(getTodayInTimeZone(new Date('2026-12-08T16:59:59Z'), 'Asia/Jakarta'), '2026-12-08');
  // 17:00:00 UTC = 00:00:00 WIB (next calendar day in Jakarta)
  assert.equal(getTodayInTimeZone(new Date('2026-12-08T17:00:00Z'), 'Asia/Jakarta'), '2026-12-09');
  // Year rollover in WIB (Dec 31 18:00 UTC = Jan 1 01:00 WIB)
  assert.equal(getTodayInTimeZone(new Date('2026-12-31T18:00:00Z'), 'Asia/Jakarta'), '2027-01-01');
});

test('getEventCountdown formats future, tomorrow, today, past, and invalid dates accurately', () => {
  assert.equal(diffCalendarDays('2026-12-20', '2026-12-08'), 12);
  assert.equal(diffCalendarDays('2026-02-30', '2026-12-08'), null);

  assert.deepEqual(getEventCountdown('2026-12-20', '2026-12-08'), {
    days: 12,
    label: 'In 12 days',
    isToday: false,
    formattedDate: '20 Dec 2026',
  });
  assert.deepEqual(getEventCountdown('2026-12-09', '2026-12-08'), {
    days: 1,
    label: 'Tomorrow',
    isToday: false,
    formattedDate: '9 Dec 2026',
  });
  assert.deepEqual(getEventCountdown('2026-12-08', '2026-12-08'), {
    days: 0,
    label: 'Today is your session',
    isToday: true,
    formattedDate: '8 Dec 2026',
  });
  assert.equal(getEventCountdown('2026-12-07', '2026-12-08'), null);
  assert.equal(getEventCountdown('', '2026-12-08'), null);
  assert.equal(getEventCountdown('2026-02-30', '2026-12-08'), null);
});

test('buildGalleryProgress transitions through Booked, Editing, Preview, Final, and optional Print steps', () => {
  // 1. Booked with upcoming session (WIB)
  const booked = buildGalleryProgress({
    eventDate: '2026-12-15',
    todayIso: '2026-12-09',
  });
  assert.equal(booked.steps.length, 4);
  assert.deepEqual(booked.steps.map((s) => `${s.id}:${s.state}`), [
    'booked:active',
    'editing:upcoming',
    'preview:upcoming',
    'final:upcoming',
  ]);
  assert.equal(booked.countdown?.label, 'In 6 days');
  assert.equal(booked.eventPassed, false);

  // 2. Session date passed in WIB (e.g. Dec 8 event at Dec 8 18:00 UTC = Dec 9 WIB) -> Editing active
  const todayWib = getTodayInTimeZone(new Date('2026-12-08T18:00:00Z'), 'Asia/Jakarta');
  const editingByDate = buildGalleryProgress({
    eventDate: '2026-12-08',
    todayIso: todayWib,
  });
  assert.equal(editingByDate.eventPassed, true);
  assert.equal(editingByDate.countdown, null);
  assert.deepEqual(editingByDate.steps.map((s) => `${s.id}:${s.state}`), [
    'booked:done',
    'editing:active',
    'preview:upcoming',
    'final:upcoming',
  ]);

  // 3. Editing active via cull_sessions signal even before date passes
  const editingBySession = buildGalleryProgress({
    eventDate: '2026-12-15',
    todayIso: '2026-12-09',
    hasEditingSession: true,
  });
  assert.equal(editingBySession.steps[1].state, 'active');

  // 4. Preview links ready (deliveryDone = false)
  const preview = buildGalleryProgress({
    eventDate: '2026-12-08',
    todayIso: '2026-12-09',
    hasAnyDeliveryLink: true,
    deliveryDone: false,
  });
  assert.deepEqual(preview.steps.map((s) => `${s.id}:${s.state}`), [
    'booked:done',
    'editing:done',
    'preview:active',
    'final:upcoming',
  ]);

  // 5. Final gallery ready (no print photos -> 4 steps)
  const finalOnly = buildGalleryProgress({
    eventDate: '2026-12-08',
    todayIso: '2026-12-09',
    hasAnyDeliveryLink: true,
    deliveryDone: true,
  });
  assert.equal(finalOnly.steps.length, 4);
  assert.deepEqual(finalOnly.steps.map((s) => `${s.id}:${s.state}`), [
    'booked:done',
    'editing:done',
    'preview:done',
    'final:done',
  ]);

  // 6. Final gallery + Print Selection (active vs submitted -> 5 steps)
  const printPending = buildGalleryProgress({
    eventDate: '2026-12-08',
    todayIso: '2026-12-09',
    hasAnyDeliveryLink: true,
    deliveryDone: true,
    hasPrintPhotos: true,
    printSubmittedAt: null,
  });
  assert.equal(printPending.steps.length, 5);
  assert.equal(printPending.steps[4].state, 'active');

  const printDone = buildGalleryProgress({
    eventDate: '2026-12-08',
    todayIso: '2026-12-09',
    hasAnyDeliveryLink: true,
    deliveryDone: true,
    hasPrintPhotos: true,
    printSubmittedAt: '2026-12-10T05:00:00Z',
  });
  assert.equal(printDone.steps[4].state, 'done');
});

test('buildEventCalendarIcs creates RFC 5545 all-day event with rollover and escaped text', () => {
  const ics = buildEventCalendarIcs({
    eventDate: '2026-12-31',
    title: 'Jane, & John; Wedding',
    galleryUrl: 'https://sshots.pages.dev/abc123def678',
    now: new Date('2026-12-08T10:00:00Z'),
  });
  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261231\r\n'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270101\r\n'));
  assert.ok(ics.includes('SUMMARY:StarShots — Jane\\, & John\\; Wedding\r\n'));
  assert.ok(ics.includes('URL:https://sshots.pages.dev/abc123def678\r\n'));
  assert.ok(ics.includes('END:VCALENDAR\r\n'));
  assert.equal(buildEventCalendarIcs({ eventDate: 'invalid' }), '');
});

test('Recently Opened storage sanitizes, strips passwords, deduplicates, caps at 5, and removes items', () => {
  assert.equal(normalizeRecentGalleryCode('ABC123DEF678'), 'abc123def678');
  assert.equal(normalizeRecentGalleryCode('a1b2c3d'), 'a1b2c3d');
  assert.equal(normalizeRecentGalleryCode('../bad'), '');

  const sanitized = sanitizeRecentGalleries([
    { code: 'ABC123DEF678', label: '  Jane Wedding  ', openedAt: 100, password: 'secret-never-store' },
    { code: 'invalid-slug', label: 'Bad', openedAt: 999 },
    { code: 'abc123def678', label: 'Jane Wedding Updated', openedAt: 200 },
  ]);
  assert.deepEqual(sanitized, [
    { code: 'abc123def678', label: 'Jane Wedding Updated', openedAt: 200 },
  ]);
  assert.equal('password' in sanitized[0], false);

  let list = [];
  for (let i = 1; i <= 7; i += 1) {
    list = upsertRecentGallery(list, {
      code: `code00${i}`,
      label: `Session ${i}`,
      openedAt: i * 1000,
    });
  }
  assert.equal(list.length, 5);
  assert.equal(list[0].code, 'code007');
  assert.equal(list[4].code, 'code003');

  const afterRemove = removeRecentGallery(list, 'code005');
  assert.equal(afterRemove.length, 4);
  assert.equal(afterRemove.some((item) => item.code === 'code005'), false);

  const backing = new Map();
  const mockStorage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => backing.set(k, v),
  };
  saveRecentGallery({ code: 'abc123def678', label: '2026.12 - Jane' }, mockStorage);
  const stored = JSON.parse(backing.get(RECENT_GALLERIES_STORAGE_KEY));
  assert.equal(stored.length, 1);
  assert.equal(stored[0].code, 'abc123def678');
  assert.equal(stored[0].label, '2026.12 - Jane');
});

test('portal index.html keeps Recently Opened hidden by default and avoids innerHTML', () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(html.includes('id="portal-recent" hidden'), true, '#portal-recent must be hidden by default');
  assert.equal(html.includes(RECENT_GALLERIES_STORAGE_KEY), true, 'index.html must read ss_recent_galleries_v1');
  assert.equal(html.includes('innerHTML'), false, 'index.html must not use innerHTML');
});

test('parseEditorialFolderTitle splits YYMMDD prefix and parenthetical occasion cleanly', () => {
  assert.deepEqual(
    parseEditorialFolderTitle('261129 Lyora Aiko Takara (1st Birthday)'),
    { title: 'Lyora Aiko Takara', subtitle: '1st Birthday', dateLabel: '29 Nov 2026' },
  );
  assert.deepEqual(
    parseEditorialFolderTitle('2026.12.05 - Kevin & Clara (Wedding)'),
    { title: 'Kevin & Clara', subtitle: 'Wedding', dateLabel: '5 Dec 2026' },
  );
  assert.deepEqual(
    parseEditorialFolderTitle('Family Portrait Session'),
    { title: 'Family Portrait Session', subtitle: '', dateLabel: '' },
  );
});

test('shouldPrioritizeGalleryFirst prioritizes photos only when links exist and invoice is paid or absent', () => {
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: true, invoice: { status: 'paid' } }), true);
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: true, invoice: { status: 'PAID' } }), true);
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: true, invoice: null }), true);
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: true, invoice: { status: 'invoice' } }), false);
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: true, invoice: { status: 'deposit' } }), false);
  assert.equal(shouldPrioritizeGalleryFirst({ hasAnyDeliveryLink: false, invoice: { status: 'paid' } }), false);
});

test('getDeliverySectionCopy omits redundant copy for 0-1 links and prompts choice for 2+ links', () => {
  assert.equal(getDeliverySectionCopy({ activeLinkCount: 0, deliveryDone: true }), '');
  assert.equal(getDeliverySectionCopy({ activeLinkCount: 1, deliveryDone: true }), '');
  assert.equal(getDeliverySectionCopy({ activeLinkCount: 1, deliveryDone: false }), '');
  assert.equal(
    getDeliverySectionCopy({ activeLinkCount: 2, deliveryDone: true }),
    'Choose your preferred delivery option below',
  );
});

test('buildGalleryProgress emits Title Case boutique summaries across all stages', () => {
  assert.equal(
    buildGalleryProgress({ eventDate: '2026-12-08', todayIso: '2026-12-09', hasAnyDeliveryLink: true, deliveryDone: true, hasPrintPhotos: true, printSubmittedAt: '2026-12-09T10:00:00Z' }).summary,
    'Gallery & Prints Complete',
  );
  assert.equal(
    buildGalleryProgress({ eventDate: '2026-12-08', todayIso: '2026-12-09', hasAnyDeliveryLink: true, deliveryDone: true, hasPrintPhotos: true }).summary,
    'Final Gallery Ready · Select Your Prints',
  );
  assert.equal(
    buildGalleryProgress({ eventDate: '2026-12-08', todayIso: '2026-12-09', hasAnyDeliveryLink: true, deliveryDone: true }).summary,
    'Final Gallery Ready',
  );
  assert.equal(
    buildGalleryProgress({ eventDate: '2026-12-08', todayIso: '2026-12-09', hasAnyDeliveryLink: true, deliveryDone: false }).summary,
    'Preview Gallery Ready',
  );
  assert.equal(
    buildGalleryProgress({ eventDate: '2026-12-08', todayIso: '2026-12-09' }).summary,
    'Editing Your Photos',
  );
});
