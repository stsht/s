import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateInvitationRsvps,
  buildGroupInvitationUrl,
  buildGuestWhatsAppShareUrl,
  buildInvitationCalendarIcs,
  buildInvitationGoogleCalendarUrl,
  formatGuestBaseName,
  formatInvitationDisplayName,
  isValidInvitationSlug,
  normalizeHonorific,
  normalizeInvitationContent,
  normalizeInvitationSlug,
  sanitizeInvitationMapsUrl,
} from './invitationHelpers.js';

test('honorifics strictly normalize to Mr. / Ms. / Mrs. and formatGuestBaseName applies smart Title Case', () => {
  assert.equal(normalizeHonorific('mr'), 'Mr.');
  assert.equal(normalizeHonorific('MS.'), 'Ms.');
  assert.equal(normalizeHonorific('mrs'), 'Mrs.');
  assert.equal(normalizeHonorific('bapak'), 'Mr.');
  assert.equal(normalizeHonorific('ibu'), 'Mrs.');
  assert.equal(normalizeHonorific('unknown'), '');

  assert.equal(formatGuestBaseName('billy regal'), 'Billy Regal');
  assert.equal(formatGuestBaseName('andy wisley dan partner'), 'Andy Wisley & Partner');
  assert.equal(formatGuestBaseName('andy wisley and family'), 'Andy Wisley & Family');
  assert.equal(formatGuestBaseName('clarissa tan dan keluarga'), 'Clarissa Tan & Family');
  assert.equal(formatGuestBaseName('anne-marie lee'), 'Anne-Marie Lee');
});

test('formatInvitationDisplayName auto-appends & Partner (2 adults) or & Family (kids >= 1 or 3+ adults) without duplicating', () => {
  assert.equal(
    formatInvitationDisplayName({ honorific: 'Mr.', name: 'andy wisley', adultsCount: 1, kidsCount: 0 }),
    'Mr. Andy Wisley',
  );
  assert.equal(
    formatInvitationDisplayName({ honorific: 'Mr.', name: 'andy wisley', adultsCount: 2, kidsCount: 0 }),
    'Mr. Andy Wisley & Partner',
  );
  assert.equal(
    formatInvitationDisplayName({ honorific: 'Mr.', name: 'andy wisley', adultsCount: 2, kidsCount: 1 }),
    'Mr. Andy Wisley & Family',
  );
  assert.equal(
    formatInvitationDisplayName({ honorific: 'Mrs.', name: 'clarissa tan', adultsCount: 3, kidsCount: 0 }),
    'Mrs. Clarissa Tan & Family',
  );
  assert.equal(
    formatInvitationDisplayName({ honorific: 'Mr.', name: 'andy wisley dan partner', adultsCount: 2, kidsCount: 0 }),
    'Mr. Andy Wisley & Partner',
  );
});

test('slug normalization & validation block reserved paths and enforce safe format', () => {
  assert.equal(normalizeInvitationSlug("Timothy's 1st Birthday!"), 'timothy-s-1st-birthday');
  assert.equal(isValidInvitationSlug('timothy-1st'), true);
  assert.equal(isValidInvitationSlug('admin'), false);
  assert.equal(isValidInvitationSlug('starshots'), false);
  assert.equal(isValidInvitationSlug('db'), false);
  assert.equal(isValidInvitationSlug('ab'), false);
});

test('sanitizeInvitationMapsUrl allows trusted Maps/Waze HTTPS URLs and rejects unsafe schemes/hosts', () => {
  assert.equal(
    sanitizeInvitationMapsUrl('https://maps.app.goo.gl/abc123XYZ'),
    'https://maps.app.goo.gl/abc123XYZ',
  );
  assert.equal(
    sanitizeInvitationMapsUrl('https://www.google.com/maps/place/Medan'),
    'https://www.google.com/maps/place/Medan',
  );
  assert.equal(sanitizeInvitationMapsUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeInvitationMapsUrl('https://evil.example.com/maps'), '');
  assert.equal(sanitizeInvitationMapsUrl('https://google.com/search?q=x'), '');
});

test('normalizeInvitationContent clamps maxPax and preserves toggles cleanly', () => {
  const c = normalizeInvitationContent({
    rsvpEnabled: true,
    splitAdultsKids: true,
    defaultMaxPax: 25,
    dressCode: { enabled: true, label: 'Pastel Cream & Sage', colors: ['#FAF8F2', '#8B9D83', 'invalid'] },
  });
  assert.equal(c.defaultMaxPax, 10);
  assert.deepEqual(c.dressCode.colors, ['#FAF8F2', '#8B9D83']);
});

test('aggregateInvitationRsvps totals Adults, Kids, Total Pax, and per-group breakdown', () => {
  const summary = aggregateInvitationRsvps([
    { attendance: 'yes', adults_count: 2, kids_count: 1, guest_group: 'Teman SMA' },
    { attendance: 'yes', adults_count: 2, kids_count: 0, guest_group: 'Kantor' },
    { attendance: 'no', adults_count: 0, kids_count: 0, guest_group: 'Teman SMA' },
  ]);
  assert.equal(summary.attendingCount, 2);
  assert.equal(summary.unableCount, 1);
  assert.equal(summary.totalAdults, 4);
  assert.equal(summary.totalKids, 1);
  assert.equal(summary.totalPax, 5);
  assert.equal(summary.byGroup['Teman SMA'].totalPax, 3);
  assert.equal(summary.byGroup['Kantor'].totalPax, 2);
});

test('buildGroupInvitationUrl, buildGuestWhatsAppShareUrl, and buildInvitationCalendarIcs generate valid outputs', () => {
  assert.equal(
    buildGroupInvitationUrl({ slug: 'timothy-1st', groupName: 'Teman SMA' }),
    'https://starshots.id/i/timothy-1st?grp=Teman%20SMA',
  );
  const waUrl = buildGuestWhatsAppShareUrl({
    slug: 'timothy-1st',
    honorific: 'Mr.',
    guestName: 'andy wisley',
    guestGroup: 'Kantor',
    maxPax: 2,
    eventTitle: "Timothy's First Birthday",
  });
  assert.match(waUrl, /^https:\/\/wa\.me\/\?text=/);
  const decoded = decodeURIComponent(waUrl.split('text=')[1]);
  assert.match(decoded, /Dear Mr\. Andy Wisley,/);
  assert.match(decoded, /https:\/\/starshots\.id\/i\/timothy-1st\?to=Mr\.\+Andy\+Wisley&grp=Kantor&pax=2/);

  const ics = buildInvitationCalendarIcs({
    title: "Timothy's First Birthday",
    eventDate: '2026-10-24',
    eventTime: '12:00 PM WIB',
    venueName: 'JW Marriott Medan',
    slug: 'timothy-1st',
  });
  assert.match(ics, /DTSTART;VALUE=DATE:20261024/);
  assert.match(ics, /DTEND;VALUE=DATE:20261025/);
  assert.match(ics, /SUMMARY:Timothy's First Birthday/);
});

test('buildGuestWhatsAppShareUrl supports custom messageTemplate and buildInvitationGoogleCalendarUrl returns valid URL', () => {
  const waCustom = buildGuestWhatsAppShareUrl({
    slug: 'timothy-1st',
    honorific: 'Mrs.',
    guestName: 'claire lin',
    guestGroup: 'Family',
    maxPax: 4,
    eventTitle: "Timothy's First Birthday",
    messageTemplate: 'Halo {name}, hadir yuk di {event}: {link}',
  });
  const decoded = decodeURIComponent(waCustom.split('text=')[1]);
  assert.match(decoded, /^Halo Mrs\. Claire Lin, hadir yuk di Timothy's First Birthday: https:\/\/starshots\.id\/i\/timothy-1st\?/);

  const gcal = buildInvitationGoogleCalendarUrl({
    title: "Timothy's First Birthday",
    eventDate: '2026-10-24',
    eventTime: '12:00 PM WIB',
    venueName: 'JW Marriott Medan',
    venueAddress: 'Jl. Putri Hijau',
    slug: 'timothy-1st',
  });
  assert.match(gcal, /^https:\/\/calendar\.google\.com\/calendar\/render\?/);
  assert.match(gcal, /action=TEMPLATE/);
  assert.match(gcal, /dates=20261024%2F20261025/);
  assert.match(gcal, /JW\+Marriott\+Medan/);
  assert.equal(buildInvitationGoogleCalendarUrl({ eventDate: 'invalid' }), '');
});
