export function parseGoogleDriveFolderId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^[A-Za-z0-9_-]{10,120}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (!host.endsWith('google.com')) return '';
    const folderMatch = url.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,120})/);
    if (folderMatch?.[1]) return folderMatch[1];
    const idParam = String(url.searchParams.get('id') || '').trim();
    if (/^[A-Za-z0-9_-]{10,120}$/.test(idParam)) return idParam;
  } catch {
    const fallback = raw.match(/\/folders\/([A-Za-z0-9_-]{10,120})/);
    if (fallback?.[1]) return fallback[1];
  }
  return '';
}

export function escapeDriveQueryLiteral(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

export function buildDriveFolderSearchQuery(name, parentId = '') {
  const clean = String(name || '').trim();
  const cleanParent = parseGoogleDriveFolderId(parentId);
  const parts = ["mimeType = 'application/vnd.google-apps.folder'", 'trashed = false'];
  if (cleanParent) parts.push(`'${cleanParent}' in parents`);
  if (clean) parts.push(`name contains '${escapeDriveQueryLiteral(clean)}'`);
  return parts.join(' and ');
}

export function buildDriveExactFolderQuery(exactName, parentId = '') {
  const clean = String(exactName || '').trim();
  const cleanParent = parseGoogleDriveFolderId(parentId);
  const parts = ["mimeType = 'application/vnd.google-apps.folder'", 'trashed = false'];
  if (cleanParent) parts.push(`'${cleanParent}' in parents`);
  if (clean) parts.push(`name = '${escapeDriveQueryLiteral(clean)}'`);
  return parts.join(' and ');
}

export function normalizeDriveReturnTo(raw) {
  const v = String(raw || '').trim();
  if (!v.startsWith('/') || v.startsWith('//')) return '/db';
  if (v === '/db' || v.startsWith('/db?') || v.startsWith('/db/') || v === '/edit' || v.startsWith('/edit?') || v.startsWith('/edit/')) {
    return v;
  }
  return '/db';
}

export function parseExifDateTimeOriginal(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  // Google Drive imageMediaMetadata.time format: "YYYY:MM:DD HH:MM:SS"
  const m = v.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
    return Number.isFinite(Date.parse(iso)) ? iso : null;
  }
  const parsed = Date.parse(v);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function deriveClientPrefixFromTitle(title) {
  const raw = String(title || '').trim();
  if (!raw) return 'Photo';
  const stripped = raw.replace(/^\d{6,8}[\s._-]+/, '').trim() || raw;
  const cleaned = stripped
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || 'Photo';
}

function getFileExtension(filename) {
  const raw = String(filename || '').trim();
  const m = raw.match(/(\.[A-Za-z0-9]{2,5})$/);
  return m ? m[1].toLowerCase() : '.jpg';
}

export function buildDriveBatchRenamePlan(photos, options = {}) {
  const list = Array.isArray(photos) ? photos : [];
  const prefix = deriveClientPrefixFromTitle(options.clientPrefix || 'Photo');
  const includeRatingSuffix = Boolean(options.includeRatingSuffix);
  const moveRejected = options.moveRejected !== false;

  const linked = list.filter((p) => Boolean(p?.driveFileId));
  const moves = [];
  const keepers = [];

  for (const p of linked) {
    const status = String(p.status || p.flag || 'unflagged');
    if (status === 'rejected') {
      if (moveRejected) {
        moves.push({
          id: String(p.id),
          driveFileId: String(p.driveFileId),
          filename: String(p.filename || p.name || ''),
        });
      }
    } else {
      keepers.push(p);
    }
  }

  keepers.sort((a, b) => {
    const ta = a.captured_at ? Date.parse(a.captured_at) : NaN;
    const tb = b.captured_at ? Date.parse(b.captured_at) : NaN;
    const hasA = Number.isFinite(ta);
    const hasB = Number.isFinite(tb);
    if (hasA && hasB && ta !== tb) return ta - tb;
    if (hasA !== hasB) return hasA ? -1 : 1;
    const sa = Number(a.sort_order ?? 0);
    const sb = Number(b.sort_order ?? 0);
    if (sa !== sb) return sa - sb;
    return String(a.filename || a.name || '').localeCompare(String(b.filename || b.name || ''));
  });

  const decorCount = keepers.filter((p) => Number(p.rating || 0) === 1).length;
  const mainCount = keepers.length - decorCount;
  const decorPad = Math.max(3, String(Math.max(1, decorCount)).length);
  const mainPad = Math.max(3, String(Math.max(1, mainCount)).length);

  let decorSeq = 0;
  let mainSeq = 0;
  const renames = [];
  let unchangedCount = 0;

  for (const p of keepers) {
    const rating = Number(p.rating || 0);
    const oldName = String(p.filename || p.name || '');
    const ext = getFileExtension(oldName);
    let newName = '';
    if (rating === 1) {
      decorSeq += 1;
      newName = `@starshots.id-${String(decorSeq).padStart(decorPad, '0')}${ext}`;
    } else {
      mainSeq += 1;
      const num = String(mainSeq).padStart(mainPad, '0');
      const suffix = includeRatingSuffix && rating > 0 ? `-${rating}` : '';
      newName = `${prefix}-${num}${suffix}${ext}`;
    }
    if (newName === oldName) {
      unchangedCount += 1;
    } else {
      renames.push({
        id: String(p.id),
        driveFileId: String(p.driveFileId),
        oldName,
        newName,
        rating,
        captured_at: p.captured_at || null,
      });
    }
  }

  return {
    totalLinked: linked.length,
    renames,
    moves,
    unchangedCount,
  };
}

export function chunkGalleryDownloadParts(
  photos,
  maxPhotosPerPart = 80,
  maxBytesPerPart = 350 * 1024 * 1024,
) {
  const list = Array.isArray(photos) ? photos : [];
  if (!list.length) return [];
  const capCount = Math.max(1, Number(maxPhotosPerPart) || 80);
  const capBytes = Math.max(10 * 1024 * 1024, Number(maxBytesPerPart) || 350 * 1024 * 1024);

  const rawParts = [];
  let current = [];
  let currentBytes = 0;
  let startIdx = 1;

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const sz = Math.max(0, Number(item?.size || 0));
    if (
      current.length > 0
      && (current.length >= capCount || (currentBytes > 0 && currentBytes + sz > capBytes))
    ) {
      rawParts.push({
        startIndex: startIdx,
        endIndex: startIdx + current.length - 1,
        photos: current,
        totalBytes: currentBytes,
      });
      startIdx += current.length;
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += sz;
  }
  if (current.length > 0) {
    rawParts.push({
      startIndex: startIdx,
      endIndex: startIdx + current.length - 1,
      photos: current,
      totalBytes: currentBytes,
    });
  }

  return rawParts.map((part, idx) => ({
    partNumber: idx + 1,
    totalParts: rawParts.length,
    ...part,
  }));
}

const VIDEO_SUBFOLDER_PATTERN = /^@?(videos?|full|clips?|highlights?|reels?|shorts?|films?)$/i;
const VIDEO_CLIP_HINT_PATTERN = /(^|[\s._@/-])(clips?|reels?|shorts?|teasers?|highlights?|story|stories|ig)([\s._/-]|$)/i;
const VIDEO_FULL_HINT_PATTERN = /(^|[\s._@/-])(full|films?|movies?|complete|long|ceremony)([\s._/-]|$)/i;

export function isVideoSubfolderName(name) {
  const clean = String(name || '').trim();
  if (!clean) return false;
  return VIDEO_SUBFOLDER_PATTERN.test(clean);
}

export function classifyDriveVideo({ name = '', folderName = '', durationMs = 0 } = {}) {
  const folder = String(folderName || '').trim();
  if (folder) {
    if (VIDEO_CLIP_HINT_PATTERN.test(folder)) return 'clip';
    if (VIDEO_FULL_HINT_PATTERN.test(folder)) return 'full';
  }
  const cleanName = String(name || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').trim();
  if (cleanName) {
    if (VIDEO_CLIP_HINT_PATTERN.test(cleanName)) return 'clip';
    if (VIDEO_FULL_HINT_PATTERN.test(cleanName)) return 'full';
  }
  const ms = Number(durationMs || 0);
  if (Number.isFinite(ms) && ms > 0 && ms < 180000) return 'clip';
  return 'full';
}

export function formatVideoDisplayTitle(filename) {
  const raw = String(filename || '').trim();
  if (!raw) return 'Event Video';
  const withoutExt = raw.replace(/\.(mp4|mov|m4v|webm|mkv|mts|m2ts|avi)$/i, '').trim();
  const cleaned = withoutExt
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw;
}

export function formatVideoDuration(durationMs) {
  const ms = Number(durationMs || 0);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatVideoResolution(width, height) {
  const w = Number(width || 0);
  const h = Number(height || 0);
  const maxDim = Math.max(w, h);
  const minDim = Math.min(w, h);
  if (!maxDim) return '';
  if (maxDim >= 3840 || minDim >= 2160) return '4K';
  if (maxDim >= 1920 || minDim >= 1080) return '1080p';
  if (maxDim >= 1280 || minDim >= 720) return '720p';
  return '';
}
