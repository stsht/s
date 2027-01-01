// Pure, deterministic domain helpers for StarShots Invitations.
// Shared cleanly between Cloudflare Worker (_worker.js) and frontend builders/viewers.

export const INVITATION_EVENT_TYPES = [
  'fullmoon',
  'four_months',
  'birthday',
  'intimate',
  'celebration',
];

export const INVITATION_THEMES = [
  'korean-pastel',
  'pure-editorial',
  'botanical-watercolor',
  'modern-oriental',
  'classic-champagne',
];

export const INVITATION_HONORIFICS = ['', 'Mr.', 'Ms.', 'Mrs.'];

const RESERVED_SLUGS = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'booking', 'cull', 'db', 'edit',
  'g', 'gallery', 'help', 'home', 'host', 'i', 'index', 'inv', 'invcs',
  'invitation', 'invitations', 'invite', 'l', 'login', 'logout', 'new',
  'portfolio', 'preview', 'privacy', 'robots', 's', 'settings', 'sitemap',
  'starshots', 'support', 't', 'terms', 'test', 'v', 'vault',
]);

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'google.com',
  'www.google.com',
  'maps.google.com',
  'waze.com',
  'www.waze.com',
]);

const UPPERCASE_WORDS = new Set(['II', 'III', 'IV', 'PT', 'CV', 'VIP']);

export function normalizeHonorific(raw = '') {
  const clean = String(raw || '').trim().toLowerCase().replace(/\.+$/, '');
  if (clean === 'mr' || clean === 'bpk' || clean === 'bapak' || clean === 'pak') return 'Mr.';
  if (clean === 'ms' || clean === 'miss') return 'Ms.';
  if (clean === 'mrs' || clean === 'ibu' || clean === 'ny') return 'Mrs.';
  return '';
}

function smartTitleWord(word) {
  const trimmed = String(word || '').trim();
  if (!trimmed) return '';
  if (trimmed === '&') return '&';
  const upper = trimmed.toUpperCase();
  if (UPPERCASE_WORDS.has(upper)) return upper;
  // Handle hyphenated names like "Anne-Marie"
  if (trimmed.includes('-')) {
    return trimmed
      .split('-')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : ''))
      .join('-');
  }
  return trimmed[0].toUpperCase() + trimmed.slice(1).toLowerCase();
}

/**
 * Formats a raw guest name into clean boutique Title Case:
 * - "billy regal" -> "Billy Regal"
 * - "andy wisley dan partner" -> "Andy Wisley & Partner"
 * - "andy wisley and family" -> "Andy Wisley & Family"
 * - Strips control characters and caps length at 80 chars.
 */
export function formatGuestBaseName(raw = '') {
  let clean = String(raw || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!clean) return '';

  // Normalize " dan " / " and " / " + " before partner/family/keluarga/guest to " & "
  clean = clean.replace(/\s+(?:dan|and|\+|&)\s+(partner|family|keluarga|wife|husband|spouse|guests?)\b/gi, (_, tail) => {
    const lower = tail.toLowerCase();
    if (lower === 'keluarga') return ' & Family';
    return ` & ${smartTitleWord(lower)}`;
  });

  // Normalize standalone " & " spacing
  clean = clean.replace(/\s*&\s*/g, ' & ');

  // Strip leading Mr./Ms./Mrs. if duplicated inside the name field
  const tokens = clean.split(' ').filter(Boolean);
  const formatted = tokens.map((tok, idx) => {
    const lower = tok.toLowerCase().replace(/\.+$/, '');
    if (idx === 0 && (lower === 'mr' || lower === 'ms' || lower === 'mrs')) {
      return `${lower[0].toUpperCase()}${lower.slice(1)}.`;
    }
    if (lower === 'dan' || lower === 'and') return '&';
    return smartTitleWord(tok);
  });

  return formatted.join(' ').trim();
}

/**
 * Composes the standardized boutique display name:
 * - Strict honorific: Mr. | Ms. | Mrs. (or empty)
 * - Auto party suffix:
 *     Solo (1 adult, 0 kids)           -> "Mr. Andy Wisley"
 *     With Partner (2 adults, 0 kids)  -> "Mr. Andy Wisley & Partner"
 *     With Family (kids >= 1 or 3+ ad) -> "Mr. Andy Wisley & Family"
 */
export function formatInvitationDisplayName({
  honorific = '',
  name = '',
  adultsCount = 1,
  kidsCount = 0,
  autoSuffix = true,
} = {}) {
  let cleanHonorific = normalizeHonorific(honorific);
  let base = formatGuestBaseName(name);
  if (!base) return '';

  // Extract leading Mr./Ms./Mrs. from base if honorific wasn't passed separately
  const leadingMatch = base.match(/^(Mr\.|Ms\.|Mrs\.)\s+(.+)$/);
  if (leadingMatch) {
    if (!cleanHonorific) cleanHonorific = leadingMatch[1];
    base = leadingMatch[2].trim();
  }

  const alreadyHasSuffix = /&\s*(Partner|Family|Wife|Husband|Spouse|Guest|Guests)$/i.test(base);
  const adults = Math.max(0, Math.min(20, Math.round(Number(adultsCount) || 0)));
  const kids = Math.max(0, Math.min(20, Math.round(Number(kidsCount) || 0)));

  let suffix = '';
  if (autoSuffix && !alreadyHasSuffix) {
    if (kids >= 1 || adults >= 3) {
      suffix = ' & Family';
    } else if (adults === 2) {
      suffix = ' & Partner';
    }
  }

  return `${cleanHonorific ? `${cleanHonorific} ` : ''}${base}${suffix}`.trim();
}

export function normalizeInvitationSlug(raw = '') {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 50);
}

export function isValidInvitationSlug(slug = '') {
  const s = String(slug || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$/.test(s)) return false;
  if (RESERVED_SLUGS.has(s)) return false;
  return true;
}

export function sanitizeInvitationMapsUrl(raw = '') {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    if (u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_MAPS_HOSTS.has(host)) return '';
    if ((host === 'google.com' || host === 'www.google.com') && !u.pathname.startsWith('/maps')) {
      return '';
    }
    return u.toString().slice(0, 500);
  } catch {
    return '';
  }
}

export function sanitizeGuestGroup(raw = '') {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

export function createDefaultInvitationContent() {
  return {
    rsvpEnabled: true,
    wishesEnabled: true,
    splitAdultsKids: true,
    defaultMaxPax: 4,
    relationPillEnabled: false,
    relationOptions: ['Family', 'Friends', 'School', 'Colleagues'],
    sessions: [],
    dressCode: {
      enabled: false,
      label: '',
      colors: [],
    },
    giftInfo: {
      enabled: false,
      bank: '',
      account: '',
      holder: '',
    },
    galleryBridge: {
      enabled: false,
      label: 'View Event Gallery',
    },
    customGreeting: '',
  };
}

export function normalizeInvitationContent(raw = {}) {
  const base = createDefaultInvitationContent();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  if (typeof raw.rsvpEnabled === 'boolean') base.rsvpEnabled = raw.rsvpEnabled;
  if (typeof raw.wishesEnabled === 'boolean') base.wishesEnabled = raw.wishesEnabled;
  if (typeof raw.splitAdultsKids === 'boolean') base.splitAdultsKids = raw.splitAdultsKids;
  if (typeof raw.relationPillEnabled === 'boolean') base.relationPillEnabled = raw.relationPillEnabled;

  if (raw.defaultMaxPax !== undefined && Number.isFinite(Number(raw.defaultMaxPax))) {
    base.defaultMaxPax = Math.max(1, Math.min(10, Math.round(Number(raw.defaultMaxPax))));
  }

  if (Array.isArray(raw.relationOptions)) {
    const cleanOpts = raw.relationOptions
      .map((item) => sanitizeGuestGroup(item))
      .filter(Boolean)
      .slice(0, 6);
    if (cleanOpts.length) base.relationOptions = cleanOpts;
  }

  if (Array.isArray(raw.sessions)) {
    base.sessions = raw.sessions
      .filter((s) => s && typeof s === 'object')
      .slice(0, 5)
      .map((s) => ({
        title: String(s.title || '').trim().slice(0, 80),
        time: String(s.time || '').trim().slice(0, 60),
        venue: String(s.venue || '').trim().slice(0, 120),
      }))
      .filter((s) => s.title || s.time);
  }

  if (raw.dressCode && typeof raw.dressCode === 'object') {
    const colors = Array.isArray(raw.dressCode.colors)
      ? raw.dressCode.colors
        .map((c) => String(c || '').trim())
        .filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))
        .slice(0, 5)
      : [];
    base.dressCode = {
      enabled: Boolean(raw.dressCode.enabled),
      label: String(raw.dressCode.label || '').trim().slice(0, 120),
      colors,
    };
  }

  if (raw.giftInfo && typeof raw.giftInfo === 'object') {
    base.giftInfo = {
      enabled: Boolean(raw.giftInfo.enabled),
      bank: String(raw.giftInfo.bank || '').trim().slice(0, 60),
      account: String(raw.giftInfo.account || '').trim().slice(0, 60),
      holder: String(raw.giftInfo.holder || '').trim().slice(0, 100),
    };
  }

  if (raw.galleryBridge && typeof raw.galleryBridge === 'object') {
    base.galleryBridge = {
      enabled: Boolean(raw.galleryBridge.enabled),
      label: String(raw.galleryBridge.label || 'View Event Gallery').trim().slice(0, 60) || 'View Event Gallery',
    };
  }

  if (typeof raw.customGreeting === 'string') {
    base.customGreeting = raw.customGreeting.trim().slice(0, 320);
  }

  return base;
}

export function aggregateInvitationRsvps(rsvps = []) {
  const list = Array.isArray(rsvps) ? rsvps : [];
  let attendingCount = 0;
  let unableCount = 0;
  let maybeCount = 0;
  let totalAdults = 0;
  let totalKids = 0;
  const byGroup = {};

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const att = String(row.attendance || '').toLowerCase();
    const adults = Math.max(0, Math.round(Number(row.adults_count ?? 0) || 0));
    const kids = Math.max(0, Math.round(Number(row.kids_count ?? 0) || 0));
    const groupKey = sanitizeGuestGroup(row.guest_group) || 'General';

    if (!byGroup[groupKey]) {
      byGroup[groupKey] = { attending: 0, unable: 0, maybe: 0, adults: 0, kids: 0, totalPax: 0 };
    }

    if (att === 'yes') {
      attendingCount += 1;
      totalAdults += adults;
      totalKids += kids;
      byGroup[groupKey].attending += 1;
      byGroup[groupKey].adults += adults;
      byGroup[groupKey].kids += kids;
      byGroup[groupKey].totalPax += adults + kids;
    } else if (att === 'no') {
      unableCount += 1;
      byGroup[groupKey].unable += 1;
    } else if (att === 'maybe') {
      maybeCount += 1;
      byGroup[groupKey].maybe += 1;
    }
  }

  return {
    totalResponses: list.length,
    attendingCount,
    unableCount,
    maybeCount,
    totalAdults,
    totalKids,
    totalPax: totalAdults + totalKids,
    byGroup,
  };
}

export function buildGroupInvitationUrl({ slug = '', groupName = '', origin = 'https://starshots.id' } = {}) {
  const cleanSlug = normalizeInvitationSlug(slug);
  if (!cleanSlug) return '';
  const base = `${String(origin || 'https://starshots.id').replace(/\/+$/, '')}/i/${encodeURIComponent(cleanSlug)}`;
  const grp = sanitizeGuestGroup(groupName);
  if (!grp) return base;
  return `${base}?grp=${encodeURIComponent(grp)}`;
}

export function buildGuestWhatsAppShareUrl({
  slug = '',
  honorific = '',
  guestName = '',
  guestGroup = '',
  maxPax = 0,
  guestToken = '',
  eventTitle = 'our celebration',
  messageTemplate = '',
  origin = 'https://starshots.id',
} = {}) {
  const cleanSlug = normalizeInvitationSlug(slug);
  if (!cleanSlug) return '';
  const base = `${String(origin || 'https://starshots.id').replace(/\/+$/, '')}/i/${encodeURIComponent(cleanSlug)}`;
  const display = formatInvitationDisplayName({ honorific, name: guestName, adultsCount: 1, kidsCount: 0, autoSuffix: false });

  const params = new URLSearchParams();
  if (guestToken) {
    params.set('g', String(guestToken).trim());
  } else {
    if (display) params.set('to', display);
    const grp = sanitizeGuestGroup(guestGroup);
    if (grp) params.set('grp', grp);
    const paxNum = Math.round(Number(maxPax) || 0);
    if (paxNum >= 1 && paxNum <= 10) params.set('pax', String(paxNum));
  }

  const query = params.toString();
  const inviteUrl = query ? `${base}?${query}` : base;
  const cleanEventTitle = String(eventTitle || 'our celebration').trim();
  let text = '';
  const rawTemplate = String(messageTemplate || '').trim();
  if (rawTemplate) {
    text = rawTemplate
      .replace(/\{name\}/g, display || 'Guest')
      .replace(/\{event\}/g, cleanEventTitle)
      .replace(/\{link\}/g, inviteUrl);
  } else {
    const greeting = display ? `Dear ${display},` : 'Hello,';
    text = `${greeting}\n\nYou are warmly invited to ${cleanEventTitle}.\n\nView your invitation & RSVP here:\n${inviteUrl}`;
  }
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function escapeIcsText(raw = '') {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildInvitationCalendarIcs({
  title = 'StarShots Event',
  eventDate = '',
  eventTime = '',
  venueName = '',
  venueAddress = '',
  mapsUrl = '',
  slug = 'event',
} = {}) {
  const dateMatch = String(eventDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) return '';
  const y = Number(dateMatch[1]);
  const m = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);
  const dtStart = `${dateMatch[1]}${dateMatch[2]}${dateMatch[3]}`;
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
  const dtEnd = `${nextDay.getUTCFullYear()}${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}${String(nextDay.getUTCDate()).padStart(2, '0')}`;

  const location = [venueName, venueAddress].map((s) => String(s || '').trim()).filter(Boolean).join(', ');
  const descParts = [
    eventTime ? `Time: ${String(eventTime).trim()}` : '',
    mapsUrl ? `Map: ${mapsUrl}` : '',
    slug ? `Invitation: https://starshots.id/i/${normalizeInvitationSlug(slug)}` : '',
  ].filter(Boolean);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//StarShots//Digital Invitation//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${normalizeInvitationSlug(slug) || 'event'}-${dtStart}@starshots.id`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${escapeIcsText(title)}`,
    ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
    ...(descParts.length ? [`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export function buildInvitationGoogleCalendarUrl({
  title = 'StarShots Event',
  eventDate = '',
  eventTime = '',
  venueName = '',
  venueAddress = '',
  mapsUrl = '',
  slug = 'event',
} = {}) {
  const dateMatch = String(eventDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) return '';
  const y = Number(dateMatch[1]);
  const m = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);
  const dtStart = `${dateMatch[1]}${dateMatch[2]}${dateMatch[3]}`;
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
  const dtEnd = `${nextDay.getUTCFullYear()}${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}${String(nextDay.getUTCDate()).padStart(2, '0')}`;

  const location = [venueName, venueAddress].map((s) => String(s || '').trim()).filter(Boolean).join(', ');
  const descParts = [
    eventTime ? `Time: ${String(eventTime).trim()}` : '',
    mapsUrl ? `Map: ${mapsUrl}` : '',
    slug ? `Invitation: https://starshots.id/i/${normalizeInvitationSlug(slug)}` : '',
  ].filter(Boolean);

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: String(title || 'StarShots Event').trim(),
    dates: `${dtStart}/${dtEnd}`,
  });
  if (location) params.set('location', location);
  if (descParts.length) params.set('details', descParts.join('\n'));
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeTelegramHtml(raw = '') {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatInvitationSubmissionTelegramMessage({
  title = '',
  eventType = 'birthday',
  eventDate = '',
  venueName = '',
  slug = '',
  mode = 'editorial',
  themeId = 'korean-pastel',
  hostName = '',
  contactDisplay = '',
  contactUrl = '',
  origin = 'https://starshots.id',
} = {}) {
  const lines = [
    '💌 <b>New Invitation Request</b>',
    `<b>Event:</b> ${escapeTelegramHtml(title || 'Untitled Event')} (${escapeTelegramHtml(eventType)})`,
    ...(eventDate ? [`<b>Date:</b> ${escapeTelegramHtml(eventDate)}`] : []),
    ...(venueName ? [`<b>Venue:</b> ${escapeTelegramHtml(venueName)}`] : []),
    `<b>Style:</b> ${escapeTelegramHtml(mode)} · ${escapeTelegramHtml(themeId)}`,
    `<b>Slug:</b> <code>/i/${escapeTelegramHtml(slug)}</code>`,
    `<b>Host:</b> ${escapeTelegramHtml(hostName || 'Unknown')}`,
    contactUrl
      ? `<b>Contact:</b> <a href="${escapeTelegramHtml(contactUrl)}">${escapeTelegramHtml(contactDisplay)}</a>`
      : `<b>Contact:</b> ${escapeTelegramHtml(contactDisplay)}`,
    `\n<a href="${escapeTelegramHtml(origin)}/db">Open /db to Publish →</a>`,
  ];
  return lines.join('\n');
}
