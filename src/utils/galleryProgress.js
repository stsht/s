export const DEFAULT_TIME_ZONE = 'Asia/Jakarta';
export const RECENT_GALLERIES_STORAGE_KEY = 'ss_recent_galleries_v1';
export const MAX_RECENT_GALLERIES = 5;

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Strictly parses a YYYY-MM-DD calendar date and rejects invalid dates
 * like 2026-02-30.
 */
export function parseIsoDate(iso = '') {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year
    || dt.getUTCMonth() !== month - 1
    || dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Returns today's YYYY-MM-DD in Asia/Jakarta (WIB) so countdowns and
 * "session date has passed" checks never drift by +/-1 day across UTC midnight.
 */
export function getTodayInTimeZone(now = new Date(), timeZone = DEFAULT_TIME_ZONE) {
  const date = now instanceof Date ? now : new Date(now);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(safeDate);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fallback below: fixed UTC+7 (WIB has no DST)
  }
  const wib = new Date(safeDate.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Exact integer calendar-day difference (targetIso - todayIso).
 * Returns null if either date is missing/invalid.
 */
export function diffCalendarDays(targetIso = '', todayIso = '') {
  const target = parseIsoDate(targetIso);
  const today = parseIsoDate(todayIso);
  if (!target || !today) return null;
  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  return Math.round((targetUtc - todayUtc) / DAY_MS);
}

export function formatEventDateDisplay(iso = '') {
  const parsed = parseIsoDate(iso);
  if (!parsed) return '';
  return `${parsed.day} ${SHORT_MONTHS[parsed.month - 1]} ${parsed.year}`;
}

export function getEventCountdown(eventDate = '', todayIso = getTodayInTimeZone()) {
  const days = diffCalendarDays(eventDate, todayIso);
  if (days === null || days < 0) return null;
  const formattedDate = formatEventDateDisplay(eventDate);
  if (days === 0) {
    return { days: 0, label: 'Today is your session', isToday: true, formattedDate };
  }
  if (days === 1) {
    return { days: 1, label: 'Tomorrow', isToday: false, formattedDate };
  }
  return { days, label: `In ${days} days`, isToday: false, formattedDate };
}

/**
 * Computes the client-facing Live Progress Tracker steps and status summary
 * using WIB calendar day boundaries.
 */
export function buildGalleryProgress({
  eventDate = '',
  todayIso = getTodayInTimeZone(),
  hasEditingSession = false,
  hasAnyDeliveryLink = false,
  deliveryDone = false,
  hasPrintPhotos = false,
  printSubmittedAt = null,
} = {}) {
  const countdown = getEventCountdown(eventDate, todayIso);
  const daysUntil = diffCalendarDays(eventDate, todayIso);
  const eventPassed = daysUntil !== null && daysUntil < 0;

  let booked = 'active';
  let editing = 'upcoming';
  let preview = 'upcoming';
  let finalStep = 'upcoming';
  let printStep = 'upcoming';
  let summary = countdown ? `Session booked · ${countdown.label}` : 'Session booked';

  if (hasAnyDeliveryLink && deliveryDone) {
    booked = 'done';
    editing = 'done';
    preview = 'done';
    finalStep = 'done';
    if (hasPrintPhotos) {
      if (printSubmittedAt) {
        printStep = 'done';
        summary = 'Final gallery & print selection complete';
      } else {
        printStep = 'active';
        summary = 'Final gallery ready · Choose your prints';
      }
    } else {
      summary = 'Your final gallery is ready';
    }
  } else if (hasAnyDeliveryLink) {
    booked = 'done';
    editing = 'done';
    preview = 'active';
    finalStep = 'upcoming';
    printStep = printSubmittedAt ? 'done' : 'upcoming';
    summary = 'Preview gallery is ready to view';
  } else if (hasEditingSession || eventPassed) {
    booked = 'done';
    editing = 'active';
    preview = 'upcoming';
    finalStep = 'upcoming';
    printStep = 'upcoming';
    summary = 'Editing & curating your photos';
  }

  const steps = [
    { id: 'booked', label: 'Booked', state: booked },
    { id: 'editing', label: 'Editing', state: editing },
    { id: 'preview', label: 'Preview', state: preview },
    { id: 'final', label: 'Final', state: finalStep },
  ];

  if (hasPrintPhotos) {
    steps.push({ id: 'print', label: 'Print', state: printStep });
  }

  return {
    steps,
    summary,
    countdown,
    eventPassed,
  };
}

export function escapeIcsText(value = '') {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsDateCompact(year, month, day) {
  return `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

function formatIcsUtcStamp(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
  return [
    String(safe.getUTCFullYear()).padStart(4, '0'),
    String(safe.getUTCMonth() + 1).padStart(2, '0'),
    String(safe.getUTCDate()).padStart(2, '0'),
    'T',
    String(safe.getUTCHours()).padStart(2, '0'),
    String(safe.getUTCMinutes()).padStart(2, '0'),
    String(safe.getUTCSeconds()).padStart(2, '0'),
    'Z',
  ].join('');
}

/**
 * Generates an RFC 5545 all-day .ics calendar file string completely on the
 * client side. Never includes gallery passwords.
 */
export function buildEventCalendarIcs({
  eventDate = '',
  title = 'Photo Session',
  galleryUrl = '',
  now = new Date(),
} = {}) {
  const parsed = parseIsoDate(eventDate);
  if (!parsed) return '';

  const startStr = formatIcsDateCompact(parsed.year, parsed.month, parsed.day);
  const nextDay = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + 1));
  const endStr = formatIcsDateCompact(
    nextDay.getUTCFullYear(),
    nextDay.getUTCMonth() + 1,
    nextDay.getUTCDate(),
  );

  const cleanTitle = String(title || '').trim() || 'Photo Session';
  const summary = cleanTitle.toLowerCase().startsWith('starshots')
    ? cleanTitle
    : `StarShots — ${cleanTitle}`;
  const cleanUrl = String(galleryUrl || '').trim();
  const description = cleanUrl
    ? `StarShots private delivery portal: ${cleanUrl}`
    : 'StarShots photo session';
  const uidSlug = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'session';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//StarShots ID//Client Portal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${startStr}-${uidSlug}@starshots.id`,
    `DTSTAMP:${formatIcsUtcStamp(now)}`,
    `DTSTART;VALUE=DATE:${startStr}`,
    `DTEND;VALUE=DATE:${endStr}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    ...(cleanUrl ? [`URL:${cleanUrl}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ];
  return lines.join('\r\n');
}

export function downloadEventCalendarIcs({
  eventDate = '',
  title = 'Photo Session',
  galleryUrl = '',
  filenameBase = 'starshots-session',
} = {}) {
  const ics = buildEventCalendarIcs({ eventDate, title, galleryUrl });
  if (!ics || typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const safeName = String(filenameBase || 'starshots-session')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'starshots-session';
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${safeName}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  return true;
}

export function normalizeRecentGalleryCode(raw = '') {
  const clean = String(raw || '').trim().toLowerCase();
  if (/^[a-z0-9]{12}$/.test(clean) || /^[a-z0-9]{7}$/.test(clean)) return clean;
  return '';
}

/**
 * Strictly sanitizes Recently Opened entries: keeps ONLY { code, label, openedAt },
 * strips any accidental sensitive fields, deduplicates, and caps at MAX_RECENT_GALLERIES.
 */
export function sanitizeRecentGalleries(items = []) {
  if (!Array.isArray(items)) return [];
  const byCode = new Map();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const code = normalizeRecentGalleryCode(raw.code);
    if (!code) continue;
    const label = String(raw.label || '').replace(/\s+/g, ' ').trim().slice(0, 90) || code;
    const openedAt = Number.isFinite(Number(raw.openedAt)) && Number(raw.openedAt) > 0
      ? Math.round(Number(raw.openedAt))
      : 0;
    const existing = byCode.get(code);
    if (!existing || openedAt > existing.openedAt) {
      byCode.set(code, { code, label, openedAt });
    }
  }
  return Array.from(byCode.values())
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, MAX_RECENT_GALLERIES);
}

export function upsertRecentGallery(items = [], { code = '', label = '', openedAt = Date.now() } = {}) {
  const cleanCode = normalizeRecentGalleryCode(code);
  if (!cleanCode) return sanitizeRecentGalleries(items);
  const cleanLabel = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 90) || cleanCode;
  const ts = Number.isFinite(Number(openedAt)) && Number(openedAt) > 0 ? Math.round(Number(openedAt)) : Date.now();
  const filtered = sanitizeRecentGalleries(items).filter((item) => item.code !== cleanCode);
  return [{ code: cleanCode, label: cleanLabel, openedAt: ts }, ...filtered].slice(0, MAX_RECENT_GALLERIES);
}

export function removeRecentGallery(items = [], code = '') {
  const cleanCode = normalizeRecentGalleryCode(code);
  if (!cleanCode) return sanitizeRecentGalleries(items);
  return sanitizeRecentGalleries(items).filter((item) => item.code !== cleanCode);
}

export function saveRecentGallery({ code = '', label = '' } = {}, storage = null) {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  const cleanCode = normalizeRecentGalleryCode(code);
  if (!store || !cleanCode) return [];
  try {
    const raw = store.getItem(RECENT_GALLERIES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const next = upsertRecentGallery(parsed, { code: cleanCode, label, openedAt: Date.now() });
    store.setItem(RECENT_GALLERIES_STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

/**
 * Parses internal folder names like "261129 Lyora Aiko Takara (1st Birthday)"
 * into clean client-facing editorial parts:
 *   { title: "Lyora Aiko Takara", subtitle: "1st Birthday", dateLabel: "29 Nov 2026" }
 */
export function parseEditorialFolderTitle(raw = '') {
  const original = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!original) return { title: '', subtitle: '', dateLabel: '' };

  let rest = original;
  let dateLabel = '';

  const yymmdd = /^(\d{2})(\d{2})(\d{2})(?:[\s._-]+|$)/.exec(rest);
  if (yymmdd) {
    const yy = Number(yymmdd[1]);
    const mm = Number(yymmdd[2]);
    const dd = Number(yymmdd[3]);
    const iso = `${2000 + yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    const formatted = formatEventDateDisplay(iso);
    if (formatted) {
      dateLabel = formatted;
      rest = rest.slice(yymmdd[0].length).trim();
    }
  } else {
    const yyyymmdd = /^(\d{4})[.\-/](\d{2})[.\-/](\d{2})(?:[\s._-]+|$)/.exec(rest);
    if (yyyymmdd) {
      const iso = `${yyyymmdd[1]}-${yyyymmdd[2]}-${yyyymmdd[3]}`;
      const formatted = formatEventDateDisplay(iso);
      if (formatted) {
        dateLabel = formatted;
        rest = rest.slice(yyyymmdd[0].length).trim();
      }
    }
  }

  let subtitle = '';
  const parenMatch = /^(.*?)\s*\(\s*([^()]+?)\s*\)\s*$/.exec(rest);
  if (parenMatch && parenMatch[1].trim()) {
    rest = parenMatch[1].trim();
    subtitle = parenMatch[2].trim();
  }

  return {
    title: rest || original,
    subtitle,
    dateLabel,
  };
}

/**
 * Returns true when the gallery delivery links should be shown above
 * billing rows (Invoice / Payment Proof): only when at least one gallery
 * link exists and there is no unpaid/deposit balance due.
 */
export function shouldPrioritizeGalleryFirst({
  hasAnyDeliveryLink = false,
  invoice = null,
} = {}) {
  if (!hasAnyDeliveryLink) return false;
  if (!invoice) return true;
  return String(invoice.status || '').trim().toLowerCase() === 'paid';
}

/**
 * Returns context-aware copy above the active delivery link(s) so a single
 * available provider never asks the client to "choose" between options.
 */
export function getDeliverySectionCopy({
  activeLinkCount = 0,
  deliveryDone = false,
} = {}) {
  const count = Number(activeLinkCount) || 0;
  if (count <= 0) return '';
  if (count === 1) {
    return deliveryDone
      ? 'Your final gallery is ready'
      : 'Your preview gallery is ready';
  }
  return 'Choose your preferred delivery option below';
}
