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

export function buildDriveFolderSearchQuery(name) {
  const clean = String(name || '').trim();
  const base = "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  if (!clean) return base;
  return `${base} and name contains '${escapeDriveQueryLiteral(clean)}'`;
}

export function normalizeDriveReturnTo(raw) {
  const v = String(raw || '').trim();
  if (!v.startsWith('/') || v.startsWith('//')) return '/db';
  if (v === '/db' || v.startsWith('/db?') || v.startsWith('/db/') || v === '/edit' || v.startsWith('/edit?') || v.startsWith('/edit/')) {
    return v;
  }
  return '/db';
}
