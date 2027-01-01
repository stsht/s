import { buildDeliveryMessage, extractDeliveryPassword } from './src/features/deliveries/deliveryMessages.js';
import {
  INVITATION_EVENT_TYPES,
  INVITATION_THEMES,
  aggregateInvitationRsvps,
  formatGuestBaseName,
  formatInvitationDisplayName,
  formatInvitationSubmissionTelegramMessage,
  isValidInvitationSlug,
  normalizeHonorific,
  normalizeInvitationContent,
  normalizeInvitationSlug,
  sanitizeGuestGroup,
  sanitizeInvitationMapsUrl,
} from './src/utils/invitationHelpers.js';
import { buildDbSearchHaystack, matchesDbSearch } from './src/utils/dbSearch.js';
import {
  buildDriveBatchRenamePlan,
  buildDriveExactFolderQuery,
  buildDriveFolderSearchQuery,
  classifyDriveVideo,
  escapeDriveQueryLiteral,
  formatVideoDisplayTitle,
  isVideoSubfolderName,
  normalizeDriveReturnTo,
  parseExifDateTimeOriginal,
  parseGoogleDriveFolderId,
} from './src/utils/googleDrive.js';

const ALLOWED_ORIGINS = new Set([
  'https://starshots.id',
  'https://www.starshots.id',
]);

function isTrustedOriginValue(originValue, request) {
  const origin = String(originValue || '').trim();
  if (!origin || origin === 'null') return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const reqOrigin = new URL(request.url).origin;
    if (origin === reqOrigin) return true;
  } catch {}
  return false;
}

function resolveAllowedOrigin(request) {
  if (!request) return 'https://starshots.id';
  const origin = String(request.headers?.get?.('origin') || '').trim();
  if (!origin) return 'https://starshots.id';
  if (isTrustedOriginValue(origin, request)) return origin;
  return 'https://starshots.id';
}

function validateMutationOrigin(request) {
  const method = String(request?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }
  const originHeader = request?.headers?.get?.('origin');
  if (originHeader !== null && originHeader !== undefined && String(originHeader).trim() !== '') {
    if (!isTrustedOriginValue(originHeader, request)) {
      return { ok: false, error: 'Forbidden origin' };
    }
    return { ok: true };
  }
  const fetchSite = String(request?.headers?.get?.('sec-fetch-site') || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    return { ok: false, error: 'Cross-site request blocked' };
  }
  const refererHeader = String(request?.headers?.get?.('referer') || '').trim();
  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin;
      if (!isTrustedOriginValue(refOrigin, request)) {
        return { ok: false, error: 'Forbidden referer' };
      }
    } catch {
      return { ok: false, error: 'Forbidden referer' };
    }
  }
  return { ok: true };
}

const corsHeaders = {
  'Access-Control-Allow-Origin': 'https://starshots.id',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Vary': 'Origin'
};

const SERVICES = [
  { key: 'gd', label: 'Google Drive' },
  { key: 'db', label: 'Dropbox' },
  { key: 'wt', label: 'WeTransfer' }
];

// Generated short codes/passwords intentionally exclude lowercase l.
const SHORT_ALPHABET = '1236789abcdefghijkmnopqrstuvwxyz';
const SHORT_CODE_LENGTH = 12;
const LEGACY_SHORT_CODE_LENGTH = 7;
const GALLERY_PASSWORD_LENGTH = 7;
// Canonical public host for client-facing delivery links.
//
// All copy/share/send paths (WhatsApp template, Instagram DM
// template, /db Short Link card, /l preview) are built off this
// constant so the URL the customer sees is always the deployed
// Pages project host. Admin/internal routes (/db, /inv, /l)
// do not depend on this — they are served from whatever origin the
// operator is currently logged in to.
const PUBLIC_SITE = 'https://starshots.id';
const LOGO_PATH = '/logo-hero.png';
const ADMIN_SESSION_COOKIE = 'ss_admin_session';
const ADMIN_SESSION_MS = 60 * 60 * 1000;
const GALLERY_SESSION_COOKIE = 'ss_gallery_session';
const GALLERY_SESSION_MS = 2 * 60 * 60 * 1000;
const GUEST_SESSION_COOKIE = 'ss_guest_session';
const GUEST_SESSION_MS = 24 * 60 * 60 * 1000;
const GUEST_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const VAULT_SESSION_COOKIE = 'ss_vault_session';
const VAULT_SESSION_MS = 24 * 60 * 60 * 1000;
const VAULT_PASSCODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const GALLERY_HASH_ALGO = 'pbkdf2_sha256';
const GALLERY_HASH_ITERATIONS = 100000;
const RATE_LIMITS = new Map();
let lastRateLimitSweep = 0;
const PUBLIC_PAYMENT_PROOF_MAX_IMAGES = 3;
const PUBLIC_PAYMENT_PROOF_MAX_DATA_CHARS = 790000;
const PAYMENT_PROOF_BUCKET = 'payment-proofs';

function cleanPublicProofImages(images = []) {
  const list = (Array.isArray(images) ? images : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .slice(0, PUBLIC_PAYMENT_PROOF_MAX_IMAGES);
  if (!list.length) throw userError('Please upload at least one payment proof.', 400);
  if (list.some((value) => !/^data:image\/(png|jpe?g|webp);base64,/i.test(value))) throw userError('Payment proof must be an image.', 400);
  if (list.reduce((sum, value) => sum + value.length, 0) > PUBLIC_PAYMENT_PROOF_MAX_DATA_CHARS) {
    throw userError('Payment proof images are too large.', 400);
  }
  return list;
}

function hasValidImageSignature(bytes, extension) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return false;
  if (extension === 'jpg') {
    return bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;
  }
  if (extension === 'png') {
    return (
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
      && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A
    );
  }
  if (extension === 'webp') {
    return (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  return false;
}

function parsePaymentProofDataUrl(value) {
  const match = /^data:image\/(png|jpe?g|webp);base64,([a-z0-9+/=\s]+)$/i.exec(String(value || '').trim());
  if (!match) throw userError('Payment proof must be an image.', 400);
  const subtype = match[1].toLowerCase();
  const extension = subtype === 'jpg' || subtype === 'jpeg' ? 'jpg' : subtype;
  const mimeType = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
  let binary;
  try {
    binary = atob(match[2].replace(/\s+/g, ''));
  } catch {
    throw userError('Invalid image file content.', 400);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (!hasValidImageSignature(bytes, extension)) {
    throw userError('Invalid image file content.', 400);
  }
  return { bytes, extension, mimeType };
}

function storageObjectPath(path = '') {
  return String(path || '').split('/').filter(Boolean).map((part) => encodeURIComponent(part)).join('/');
}

async function paymentProofStorageRequest(env, objectPath, options = {}) {
  const { url, key } = getSupabase(env);
  const target = `${url}/storage/v1/object/${storageObjectPath(`${PAYMENT_PROOF_BUCKET}/${objectPath}`)}`;
  const response = await fetch(target, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const text = await response.text();
    const err = new Error(text || `Payment proof storage error ${response.status}`);
    err.storage = true;
    throw err;
  }
  return response;
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function responseCorsHeaders(request = null) {
  if (!request) return corsHeaders;
  return {
    ...corsHeaders,
    'Access-Control-Allow-Origin': resolveAllowedOrigin(request),
  };
}

function json(data, status = 200, headers = {}, request = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...responseCorsHeaders(request),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    }
  });
}

function userError(message, status = 400) {
  const err = new Error(message);
  err.expose = true;
  err.status = status;
  return err;
}

function publicServerError(scope, error, fallback) {
  const ref = typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  console.error(
    `[api] ${scope} ref=${ref}`,
    error?.status || '',
    error?.code || '',
    error?.stack || error?.message || error
  );
  return fallback;
}

function driveUpstreamErrorResponse(scope, status, upstreamBody, fallback) {
  const upstreamErr = upstreamBody?.error || upstreamBody;
  const httpStatus = Number(status) || 502;
  publicServerError(
    scope,
    { status: httpStatus, message: upstreamErr?.message || (typeof upstreamErr === 'string' ? upstreamErr : '') },
    fallback
  );
  if (httpStatus === 401 || httpStatus === 403) {
    return json(
      {
        error: 'Google Drive authorization expired or access denied. Please reconnect.',
        ...(httpStatus === 401 ? { needsConnect: true } : {}),
      },
      httpStatus
    );
  }
  if (httpStatus === 404) {
    return json({ error: 'Requested Google Drive folder or file was not found.' }, 404);
  }
  if (httpStatus === 429) {
    return json({ error: 'Google Drive rate limit reached. Please try again shortly.' }, 429);
  }
  return json({ error: fallback }, httpStatus >= 500 ? 502 : 400);
}

function safeDecodePathParam(value = '') {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

function getSupabase(env) {
  // Defensive normalisation. PostgREST returns PGRST125 ("Invalid path
  // specified in request URL") whenever the request URL is malformed,
  // and the two malformations we have observed in deploys are:
  //   1. SUPABASE_URL with a trailing slash (or several) -> when our
  //      canonical "/rest/v1/..." paths are appended the resulting
  //      URL contains "//" after the host.
  //   2. SUPABASE_URL configured to already include the "/rest/v1"
  //      suffix -> appending "/rest/v1/..." again produces
  //      "/rest/v1/rest/v1/...", which PostgREST rejects.
  // Stripping both shapes here makes supabaseFetch robust regardless
  // of how SUPABASE_URL is set at deploy time.
  const raw = String(env.SUPABASE_URL || '').trim();
  const url = raw
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1(?:\/.*)?$/i, '');
  const key = env.SUPABASE_SECRET_KEY || '';
  if (!url || !key) throw new Error('Supabase environment variables are missing.');
  return { url, key };
}

async function supabaseFetch(env, path, options = {}) {
  const { url, key } = getSupabase(env);
  const cleanPath = String(path || '').startsWith('/') ? path : `/${path || ''}`;
  // Collapse any accidental "//" inside the path portion (anywhere
  // other than directly after the "https:" scheme separator).
  const target = `${url}${cleanPath}`.replace(/([^:])\/{2,}/g, '$1/');
  const response = await fetch(target, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    const text = await response.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch {}
    const error = new Error(parsed?.message || text || `Supabase error ${response.status}`);
    error.status = response.status;
    error.code = parsed?.code || '';
    error.supabase = true;
    throw error;
  }

  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function getAdminPassword(env) {
  const password = String(env.ADMIN_PASSWORD || '').trim();
  if (!password) {
    throw new Error('ADMIN_PASSWORD Cloudflare Secret is missing. Run: npx wrangler pages secret put ADMIN_PASSWORD --project-name=starshots');
  }
  return password;
}

async function verifyAdminPassword(env, password) {
  return safeEqual(String(password || '').trim(), getAdminPassword(env));
}

function safeEqual(a = '', b = '') {
  const left = String(a);
  const right = String(b);
  let diff = left.length ^ right.length;
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i += 1) diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  return diff === 0;
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomToken(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Bytes(value) {
  const data = new TextEncoder().encode(String(value || ''));
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

function codeFromBytes(bytes, length = SHORT_CODE_LENGTH) {
  let code = '';
  for (let i = 0; code.length < length; i += 1) {
    const byte = bytes[i % bytes.length] ^ ((i * 29 + length) & 255);
    code += SHORT_ALPHABET[byte % SHORT_ALPHABET.length];
  }
  return code;
}

function normalizeCodePart(value = '', max = 80) {
  return String(value || '')
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/["'’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function stripCodeBrackets(value = '') {
  return String(value || '').replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ');
}

function deliveryCodeContext(raw = {}) {
  const folder = normalizeCodePart(raw.folderName || raw.folder_name || raw.baseSlug || raw.base_slug, 160);
  const parts = stripCodeBrackets(folder).split(/\s+/).filter(Boolean);
  let yymmdd = '';
  let firstName = '';
  if (/^\d{6}$/.test(parts[0] || '')) {
    yymmdd = parts[0];
    firstName = parts[1] || '';
  } else if (/^\d{8}$/.test(parts[0] || '')) {
    yymmdd = parts[0].slice(2);
    firstName = parts[1] || '';
  } else {
    firstName = parts[0] || '';
  }
  const clientName = normalizeCodePart(raw.clientName || raw.client_name || raw.name, 160);
  return {
    yymmdd,
    firstName: firstName || clientName.split(' ')[0] || '',
    title: normalizeCodePart((raw.title || raw.client_title) ?? 'Ms.', 20),
    clientName
  };
}

async function contextCode(purpose, length, raw = {}, extra = '') {
  const context = deliveryCodeContext(raw);
  const nonce = randomToken(24);
  const digest = await sha256Bytes([
    purpose,
    context.yymmdd,
    context.firstName,
    context.title,
    context.clientName,
    extra,
    Date.now(),
    nonce
  ].join('|'));
  return codeFromBytes(digest, length);
}

async function hmacSha256(secret, value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return base64UrlEncode(new Uint8Array(signature));
}

function getSessionSigningSecret(env) {
  const dedicated = String(env?.ADMIN_SESSION_SECRET || '').trim();
  if (dedicated) return { secret: dedicated, dedicated: true };
  return { secret: getAdminPassword(env), dedicated: false };
}

async function signSessionPayload(env, domain, payload) {
  const { secret } = getSessionSigningSecret(env);
  return hmacSha256(`${secret}|ss-session:${domain}`, payload);
}

async function verifySessionSignature(env, domain, payload, signature) {
  const sig = String(signature || '');
  if (!sig) return false;
  const { secret, dedicated } = getSessionSigningSecret(env);
  const expected = await hmacSha256(`${secret}|ss-session:${domain}`, payload);
  if (safeEqual(sig, expected)) return true;
  // Backward-compatible fallback ONLY when ADMIN_SESSION_SECRET is not set,
  // so existing cookies minted before domain separation stay valid until expiry.
  // Once ADMIN_SESSION_SECRET is configured, ADMIN_PASSWORD-signed cookies are rejected.
  if (!dedicated) {
    const legacyExpected = await hmacSha256(secret, payload);
    if (safeEqual(sig, legacyExpected)) return true;
  }
  return false;
}

function getCookie(request, name) {
  const cookies = String(request.headers.get('cookie') || '').split(';');
  const prefix = `${name}=`;
  const match = cookies.map((item) => item.trim()).find((item) => item.startsWith(prefix));
  if (!match) return '';
  try {
    return decodeURIComponent(match.slice(prefix.length));
  } catch {
    return '';
  }
}

const ADMIN_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

async function createAdminSessionData(env, issuedAt = Date.now()) {
  const now = Date.now();
  const cleanIssuedAt = Number.isSafeInteger(issuedAt) && issuedAt > 0 && issuedAt <= now ? issuedAt : now;
  const maxAllowedExpiry = cleanIssuedAt + ADMIN_SESSION_MAX_AGE_MS;
  const expiresAt = Math.min(now + ADMIN_SESSION_MS, maxAllowedExpiry);
  const nonce = randomToken(12);
  const payload = `v2.${cleanIssuedAt}.${expiresAt}.${nonce}`;
  const signature = await signSessionPayload(env, 'admin', payload);
  const cookie = `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(`${payload}.${signature}`)}; Path=/; HttpOnly; Secure; SameSite=Lax`;
  return { cookie, expiresAt, issuedAt: cleanIssuedAt };
}

async function createAdminSessionCookie(env) {
  const { cookie } = await createAdminSessionData(env);
  return cookie;
}

function clearAdminSessionCookie() {
  return `${ADMIN_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function deliveryPasswordVersion(delivery) {
  const num = Math.floor(Number(delivery?.password_version) || 1);
  return num >= 1 ? num : 1;
}

async function createGallerySession(env, deliveryId, passwordVersion = 1) {
  const cleanId = String(deliveryId || '').trim();
  if (!cleanId) throw new Error('Cannot create a gallery session without a delivery ID.');
  const version = Math.max(1, Math.floor(Number(passwordVersion) || 1));
  const expiresAt = Date.now() + GALLERY_SESSION_MS;
  const nonce = randomToken(12);
  // v3 binds the session to deliveries.password_version so changing or
  // resetting the gallery password immediately invalidates all prior sessions.
  const payload = `v3.${cleanId}.${version}.${expiresAt}.${nonce}`;
  const signature = await signSessionPayload(env, 'gallery', payload);
  const cookie = `${GALLERY_SESSION_COOKIE}=${encodeURIComponent(`${payload}.${signature}`)}; Path=/; Max-Age=${Math.floor(GALLERY_SESSION_MS / 1000)}; HttpOnly; Secure; SameSite=Lax`;
  return { cookie, expiresAt, passwordVersion: version };
}

async function verifyAdminSessionCookiePayload(request, env) {
  const token = getCookie(request, ADMIN_SESSION_COOKIE);
  const parts = token.split('.');
  const now = Date.now();
  if (parts.length === 5 && parts[0] === 'v2') {
    const [, issuedAtRaw, expiresAtRaw, nonce, signature] = parts;
    const issuedAt = Number(issuedAtRaw);
    const expiresAt = Number(expiresAtRaw);
    if (
      !Number.isSafeInteger(issuedAt)
      || !Number.isSafeInteger(expiresAt)
      || issuedAt <= 0
      || issuedAt > now + 5000
      || expiresAt <= now
      || expiresAt - now > ADMIN_SESSION_MS
      || now - issuedAt > ADMIN_SESSION_MAX_AGE_MS
      || !nonce
      || !signature
    ) {
      return { valid: false, expiresAt: 0, issuedAt: 0 };
    }
    const payload = `v2.${issuedAtRaw}.${expiresAtRaw}.${nonce}`;
    if (!await verifySessionSignature(env, 'admin', payload, signature)) {
      return { valid: false, expiresAt: 0, issuedAt: 0 };
    }
    return { valid: true, expiresAt, issuedAt };
  }
  if (parts.length !== 3) return { valid: false, expiresAt: 0, issuedAt: 0 };
  const [expiresAtRaw, nonce, signature] = parts;
  const expiresAt = Number(expiresAtRaw);
  if (
    !Number.isSafeInteger(expiresAt)
    || expiresAt <= now
    || expiresAt - now > ADMIN_SESSION_MS
    || !nonce
    || !signature
  ) {
    return { valid: false, expiresAt: 0, issuedAt: 0 };
  }
  const payload = `${expiresAtRaw}.${nonce}`;
  if (!await verifySessionSignature(env, 'admin', payload, signature)) {
    return { valid: false, expiresAt: 0, issuedAt: 0 };
  }
  return { valid: true, expiresAt, issuedAt: now };
}

async function verifyAdminSessionCookie(request, env) {
  const session = await verifyAdminSessionCookiePayload(request, env);
  return session.valid;
}

async function readVaultSessionForDelivery(request, env, deliveryOrId) {
  const vaultSession = await readVaultSessionCookie(request, env);
  if (!vaultSession.valid || !vaultSession.clientId) {
    return { valid: false, expiresAt: 0, passwordVersion: 0, viaVault: false, vaultCode: '' };
  }
  const hasDeliveryObj = Boolean(deliveryOrId && typeof deliveryOrId === 'object');
  const delivery = hasDeliveryObj
    ? deliveryOrId
    : await getDeliveryById(env, String(deliveryOrId || '').trim()).catch(() => null);
  if (!delivery?.id || !delivery.client_id || String(delivery.client_id) !== String(vaultSession.clientId)) {
    return { valid: false, expiresAt: 0, passwordVersion: 0, viaVault: false, vaultCode: '' };
  }
  const client = await getClientById(env, vaultSession.clientId).catch(() => null);
  if (!client?.id || !client.vault_enabled || clientVaultVersion(client) !== vaultSession.vaultVersion) {
    return { valid: false, expiresAt: 0, passwordVersion: 0, viaVault: false, vaultCode: '' };
  }
  const linkedInvoice = await findInvoiceForDelivery(env, delivery).catch(() => null);
  if (isVendorScopedDelivery(delivery, client, linkedInvoice)) {
    return { valid: false, expiresAt: 0, passwordVersion: 0, viaVault: false, vaultCode: '' };
  }
  return {
    valid: true,
    expiresAt: vaultSession.expiresAt,
    passwordVersion: deliveryPasswordVersion(delivery),
    viaVault: true,
    vaultCode: cleanVaultCode(client.vault_code || '')
  };
}

async function readGallerySessionCookie(request, env, deliveryOrId) {
  const hasDeliveryObj = Boolean(deliveryOrId && typeof deliveryOrId === 'object');
  const expectedId = String(hasDeliveryObj ? deliveryOrId.id : (deliveryOrId || '')).trim();
  const expectedVersion = hasDeliveryObj ? deliveryPasswordVersion(deliveryOrId) : null;
  const token = getCookie(request, GALLERY_SESSION_COOKIE);
  const parts = token.split('.');
  if (!expectedId) return { valid: false, expiresAt: 0, passwordVersion: 0, viaVault: false, vaultCode: '' };

  let sessionDeliveryId = '';
  let sessionVersion = 1;
  let expiresAtRaw = '';
  let nonce = '';
  let signature = '';
  let payload = '';

  if (parts.length === 6 && parts[0] === 'v3') {
    const [, sid, verRaw, expRaw, n, sig] = parts;
    const ver = Number(verRaw);
    if (Number.isSafeInteger(ver) && ver >= 1) {
      sessionDeliveryId = sid;
      sessionVersion = ver;
      expiresAtRaw = expRaw;
      nonce = n;
      signature = sig;
      payload = `v3.${sid}.${verRaw}.${expRaw}.${n}`;
    }
  } else if (parts.length === 5 && parts[0] === 'v2') {
    // Legacy v2 cookies only remain valid while password_version === 1.
    // The moment a password is changed or reset (version >= 2), v2 cookies are rejected.
    const [, sid, expRaw, n, sig] = parts;
    sessionDeliveryId = sid;
    sessionVersion = 1;
    expiresAtRaw = expRaw;
    nonce = n;
    signature = sig;
    payload = `v2.${sid}.${expRaw}.${n}`;
  }

  const expiresAt = Number(expiresAtRaw);
  const now = Date.now();
  const hasValidToken = Boolean(
    payload
    && sessionDeliveryId === expectedId
    && (expectedVersion === null || sessionVersion === expectedVersion)
    && Number.isSafeInteger(expiresAt)
    && expiresAt > now
    && expiresAt - now <= GALLERY_SESSION_MS
    && nonce
    && signature
    && await verifySessionSignature(env, 'gallery', payload, signature)
  );

  if (hasValidToken) {
    // When callers pass only a deliveryId string (e.g. /api/open-link or /api/click),
    // verify password_version against the live delivery row so password changes
    // immediately revoke stale sessions everywhere.
    if (expectedVersion === null) {
      const liveDelivery = await getDeliveryById(env, expectedId).catch(() => null);
      if (liveDelivery?.id && deliveryPasswordVersion(liveDelivery) === sessionVersion) {
        return { valid: true, expiresAt, passwordVersion: sessionVersion, viaVault: false, vaultCode: '' };
      }
    } else {
      return { valid: true, expiresAt, passwordVersion: sessionVersion, viaVault: false, vaultCode: '' };
    }
  }

  // Fallback: if the visitor already unlocked their Personal Vault, seamlessly
  // authorize access to their own non-vendor deliveries without prompting again.
  return await readVaultSessionForDelivery(request, env, deliveryOrId);
}

async function verifyGallerySessionCookie(request, env, deliveryOrId) {
  const session = await readGallerySessionCookie(request, env, deliveryOrId);
  return session.valid;
}

function cleanGuestCode(value = '') {
  const clean = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean.length >= 8 && clean.length <= 24 ? clean : '';
}

function generateGuestCode(length = 12) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += GUEST_CODE_ALPHABET[bytes[i] % GUEST_CODE_ALPHABET.length];
  }
  return out;
}

async function createGuestSession(env, deliveryId, guestCode) {
  const cleanId = String(deliveryId || '').trim();
  const cleanCode = cleanGuestCode(guestCode);
  if (!cleanId || !cleanCode) throw new Error('Cannot create a guest session without delivery ID and guest code.');
  const expiresAt = Date.now() + GUEST_SESSION_MS;
  const nonce = randomToken(12);
  const payload = `g1.${cleanId}.${cleanCode}.${expiresAt}.${nonce}`;
  const signature = await signSessionPayload(env, 'guest', payload);
  const cookie = `${GUEST_SESSION_COOKIE}=${encodeURIComponent(`${payload}.${signature}`)}; Path=/; Max-Age=${Math.floor(GUEST_SESSION_MS / 1000)}; HttpOnly; Secure; SameSite=Lax`;
  return { cookie, expiresAt };
}

async function readGuestSessionCookie(request, env, expectedDeliveryId = '', expectedGuestCode = '') {
  const token = getCookie(request, GUEST_SESSION_COOKIE);
  const parts = token.split('.');
  if (parts.length !== 6 || parts[0] !== 'g1') return { valid: false, deliveryId: '', guestCode: '', expiresAt: 0 };
  const [, sessionDeliveryId, sessionGuestCode, expiresAtRaw, nonce, signature] = parts;
  const expiresAt = Number(expiresAtRaw);
  const now = Date.now();
  const wantId = String(expectedDeliveryId || '').trim();
  const wantCode = cleanGuestCode(expectedGuestCode);
  if (
    !sessionDeliveryId
    || !cleanGuestCode(sessionGuestCode)
    || (wantId && sessionDeliveryId !== wantId)
    || (wantCode && sessionGuestCode !== wantCode)
    || !Number.isSafeInteger(expiresAt)
    || expiresAt <= now
    || expiresAt - now > GUEST_SESSION_MS
    || !nonce
    || !signature
  ) {
    return { valid: false, deliveryId: '', guestCode: '', expiresAt: 0 };
  }
  const payload = `${parts[0]}.${sessionDeliveryId}.${sessionGuestCode}.${expiresAtRaw}.${nonce}`;
  if (!await verifySessionSignature(env, 'guest', payload, signature)) return { valid: false, deliveryId: '', guestCode: '', expiresAt: 0 };
  return { valid: true, deliveryId: sessionDeliveryId, guestCode: sessionGuestCode, expiresAt };
}

async function verifyGuestSessionCookie(request, env, delivery) {
  if (!delivery?.id || !delivery.guest_enabled) return false;
  const activeCode = cleanGuestCode(delivery.guest_code);
  if (!activeCode) return false;
  const session = await readGuestSessionCookie(request, env, delivery.id, activeCode);
  return session.valid;
}

async function verifyGuestSessionForDeliveryId(request, env, deliveryId) {
  const session = await readGuestSessionCookie(request, env, deliveryId);
  if (!session.valid) return false;
  const delivery = await getDeliveryById(env, deliveryId).catch(() => null);
  if (!delivery?.id || !delivery.guest_enabled) return false;
  return cleanGuestCode(delivery.guest_code) === session.guestCode;
}

async function getDeliveryByGuestCode(env, code) {
  const clean = cleanGuestCode(code);
  if (!clean) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=*&guest_code=eq.${encodeURIComponent(clean)}&guest_enabled=eq.true&limit=1`
  ).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.id || !row.guest_enabled || cleanGuestCode(row.guest_code) !== clean) return null;
  return row;
}

function cleanVaultCode(value = '') {
  const clean = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean.length >= 8 && clean.length <= 24 ? clean : '';
}

function generateVaultCode(length = 12) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += GUEST_CODE_ALPHABET[bytes[i] % GUEST_CODE_ALPHABET.length];
  }
  return out;
}

function generateVaultPasscode(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += VAULT_PASSCODE_ALPHABET[bytes[i] % VAULT_PASSCODE_ALPHABET.length];
  }
  return out;
}

function clientVaultVersion(client) {
  const num = Math.floor(Number(client?.vault_version) || 1);
  return num >= 1 ? num : 1;
}

async function hashVaultPasscode(passcode) {
  const salt = randomToken(16);
  const digest = await deriveGalleryPasswordDigest(String(passcode || '').trim(), salt);
  return `${GALLERY_HASH_ALGO}$${GALLERY_HASH_ITERATIONS}$${salt}$${digest}`;
}

async function encodeVaultPasscodeForStorage(env, passcode) {
  const hash = await hashVaultPasscode(passcode);
  const enc = await encryptGalleryPasswordToken(env, passcode);
  return enc ? `${hash}\n${enc}` : hash;
}

async function verifyVaultPasscode(client, passcode) {
  const stored = String(client?.vault_passcode_hash || '').replace(ENC_PASSWORD_MARKER_RE, '').trim();
  const attempt = String(passcode || '').trim();
  if (!stored || !attempt) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== GALLERY_HASH_ALGO) return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expectedDigest = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 500000 || !salt || !expectedDigest) {
    return false;
  }
  const actual = await deriveGalleryPasswordDigest(attempt, salt, iterations);
  return safeEqual(actual, expectedDigest);
}

async function createVaultSession(env, clientId, vaultVersion = 1) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) throw new Error('Cannot create a vault session without a client ID.');
  const version = Math.max(1, Math.floor(Number(vaultVersion) || 1));
  const expiresAt = Date.now() + VAULT_SESSION_MS;
  const payload = `v1:${cleanId}:${version}:${expiresAt}`;
  const signature = await signSessionPayload(env, 'vault', payload);
  const cookie = `${VAULT_SESSION_COOKIE}=${encodeURIComponent(`${payload}:${signature}`)}; Path=/; Max-Age=${Math.floor(VAULT_SESSION_MS / 1000)}; HttpOnly; Secure; SameSite=Lax`;
  return { cookie, expiresAt, vaultVersion: version };
}

async function readVaultSessionCookie(request, env, expectedClientOrId = null) {
  const token = getCookie(request, VAULT_SESSION_COOKIE);
  const parts = token.split(':');
  if (parts.length !== 5 || parts[0] !== 'v1') {
    return { valid: false, clientId: '', vaultVersion: 0, expiresAt: 0 };
  }
  const [, sessionClientId, verRaw, expRaw, signature] = parts;
  const sessionVersion = Number(verRaw);
  const expiresAt = Number(expRaw);
  const now = Date.now();
  const hasClientObj = Boolean(expectedClientOrId && typeof expectedClientOrId === 'object');
  const expectedId = String(hasClientObj ? expectedClientOrId.id : (expectedClientOrId || '')).trim();
  const expectedVersion = hasClientObj ? clientVaultVersion(expectedClientOrId) : null;

  if (
    !sessionClientId
    || !Number.isSafeInteger(sessionVersion)
    || sessionVersion < 1
    || (expectedId && sessionClientId !== expectedId)
    || (expectedVersion !== null && sessionVersion !== expectedVersion)
    || !Number.isSafeInteger(expiresAt)
    || expiresAt <= now
    || expiresAt - now > VAULT_SESSION_MS
    || !signature
  ) {
    return { valid: false, clientId: '', vaultVersion: 0, expiresAt: 0 };
  }
  const payload = `v1:${sessionClientId}:${verRaw}:${expRaw}`;
  if (!await verifySessionSignature(env, 'vault', payload, signature)) {
    return { valid: false, clientId: '', vaultVersion: 0, expiresAt: 0 };
  }
  return { valid: true, clientId: sessionClientId, vaultVersion: sessionVersion, expiresAt };
}

async function getClientById(env, clientId) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/clients?select=*&id=eq.${encodeURIComponent(cleanId)}&limit=1`
  ).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : rows;
  return row?.id ? row : null;
}

async function getClientByVaultCode(env, code) {
  const clean = cleanVaultCode(code);
  if (!clean) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/clients?select=*&vault_code=eq.${encodeURIComponent(clean)}&vault_enabled=eq.true&limit=1`
  ).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.id || !row.vault_enabled || cleanVaultCode(row.vault_code) !== clean) return null;
  return row;
}

async function verifyAdminRequest(request, env) {
  // Admin authentication is strictly HttpOnly session cookie only;
  // /api/admin-check is the sole password verification endpoint.
  return await verifyAdminSessionCookie(request, env);
}

async function deriveGalleryPasswordDigest(password, salt, iterations = GALLERY_HASH_ITERATIONS) {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(String(password || '')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(String(salt || '')), iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return base64UrlEncode(new Uint8Array(bits));
}

async function hashGalleryPassword(password) {
  const salt = randomToken(16);
  const digest = await deriveGalleryPasswordDigest(password, salt);
  return {
    password_hash: `${GALLERY_HASH_ALGO}$${GALLERY_HASH_ITERATIONS}$${digest}`,
    password_salt: salt
  };
}

function parseGalleryHash(value = '') {
  const raw = String(value || '').trim();
  const parts = raw.split('$');
  if (parts.length === 3 && parts[0] === GALLERY_HASH_ALGO) {
    return { iterations: Number(parts[1]) || GALLERY_HASH_ITERATIONS, digest: parts[2], formatted: true };
  }
  return { iterations: GALLERY_HASH_ITERATIONS, digest: raw, formatted: false };
}

async function verifyGalleryPassword(delivery, password) {
  const attempt = String(password || '').trim();
  if (!attempt) return false;
  const hash = String(delivery?.password_hash || '').trim();
  const salt = String(delivery?.password_salt || '').trim();
  if (!hash || !salt) return false;
  const parsed = parseGalleryHash(hash);
  if (!Number.isFinite(parsed.iterations) || parsed.iterations < 10000 || parsed.iterations > 500000) return false;
  const digest = await deriveGalleryPasswordDigest(attempt, salt, parsed.iterations);
  return safeEqual(digest, parsed.digest);
}

function cleanSlug(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function normalizeGalleryCode(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = normalized.match(/^(\d{6})\s*([a-z0-9].*)$/);
  if (!match) return '';
  const rest = match[2].trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  return rest ? `${match[1]}-${rest}`.slice(0, 80) : '';
}


function titleCaseName(value) {
  return String(value || '')
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function galleryCodeFromSlug(slug) {
  const parts = String(slug || '').split('-').filter(Boolean);
  if (!parts.length) return '';
  return `${parts[0]} ${titleCaseName(parts.slice(1).join(' '))}`.trim();
}





function randomShortCode(length = SHORT_CODE_LENGTH) {
  let code = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) code += SHORT_ALPHABET[byte % SHORT_ALPHABET.length];
  return code;
}

function cleanShortCode(value) {
  const code = String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (code.length === LEGACY_SHORT_CODE_LENGTH) return /^[a-z0-9]{7}$/.test(code) ? code : '';
  if (code.length !== SHORT_CODE_LENGTH) return '';
  return /^[1236789abcdefghijklmnopqrstuvwxyz]+$/.test(code) ? code : '';
}

function shortCodeFromText(value = '') {
  const text = String(value || '');
  // Accept both the current public host (sshots.pages.dev) and the
  // legacy alias (starshots.pages.dev) so old saved messages keep
  // resolving to the same short code on /db. The host change does
  // not affect the slug logic itself.
  const match = text.match(/(?:https?:\/\/)?(?:www\.)?s(?:tar)?shots\.pages\.dev\/([a-z0-9]{7}|[a-z0-9]{12})(?![a-z0-9-])/i);
  return match ? cleanShortCode(match[1]) : '';
}

const PASSWORD_HISTORY_MARKER_RE = /\n?\[SS_PASSWORD_HISTORY:([^\]]*)\]\s*/g;
const ENC_PASSWORD_MARKER_RE = /\n?\[SS_ENC_PASS:v1:([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\]\s*/;

function base64UrlDecodeBytes(value = '') {
  const base64 = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveGalleryCipherKeys(env, purpose = 'gallery-pass') {
  const encKey = String(env?.ENCRYPTION_KEY || '').trim();
  const adminPass = String(env?.ADMIN_PASSWORD || '').trim();
  const supaKey = String(env?.SUPABASE_SECRET_KEY || '').trim();
  const materials = [];
  // Primary purpose-separated v2 key when ENCRYPTION_KEY is configured
  if (encKey) {
    materials.push(`ss-${purpose}-aes-gcm-v2|${encKey}`);
    materials.push(`ss-gallery-aes-gcm-v1|${encKey}`);
    if (adminPass && adminPass !== encKey) {
      materials.push(`ss-gallery-aes-gcm-v1|${adminPass}`);
    }
  } else {
    for (const secret of [...new Set([adminPass, supaKey].filter(Boolean))]) {
      materials.push(`ss-gallery-aes-gcm-v1|${secret}`);
    }
  }
  const keys = [];
  for (const mat of materials) {
    const keyBytes = await sha256Bytes(mat);
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    keys.push(key);
  }
  return keys;
}

async function encryptGalleryPasswordToken(env, password = '') {
  const clean = String(password || '').trim();
  if (!clean) return '';
  try {
    const keys = await deriveGalleryCipherKeys(env);
    if (!keys.length) return '';
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const data = new TextEncoder().encode(clean);
    const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keys[0], data);
    const cipherBytes = new Uint8Array(cipherBuffer);
    return `[SS_ENC_PASS:v1:${base64UrlEncode(iv)}.${base64UrlEncode(cipherBytes)}]`;
  } catch {
    return '';
  }
}

async function decryptGalleryPasswordToken(env, text = '') {
  const match = String(text || '').match(ENC_PASSWORD_MARKER_RE);
  if (!match?.[1] || !match?.[2]) return '';
  try {
    const iv = base64UrlDecodeBytes(match[1]);
    const cipherBytes = base64UrlDecodeBytes(match[2]);
    const keys = await deriveGalleryCipherKeys(env);
    for (const key of keys) {
      try {
        const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
        const decoded = new TextDecoder().decode(plainBuffer).trim();
        if (decoded) return decoded;
      } catch {
        /* try next key */
      }
    }
  } catch {
    /* ignore malformed token */
  }
  return '';
}

function hasStoredDeliveryPassword(delivery = {}) {
  const plain = String(delivery.password || '').trim();
  if (plain && plain !== '[protected]') return true;
  const text = [delivery.generated_text_whatsapp, delivery.generated_text_instagram].filter(Boolean).join('\n');
  if (ENC_PASSWORD_MARKER_RE.test(text)) return true;
  const extracted = extractDeliveryPassword(text);
  return Boolean(extracted && extracted !== '[protected]');
}

async function deliveryPasswordForDisplay(delivery = {}, env = null) {
  if (delivery?.password_set_by_client) return '';
  const plain = String(delivery.password || '').trim();
  if (plain && plain !== '[protected]') return plain;
  const text = [delivery.generated_text_instagram, delivery.generated_text_whatsapp].filter(Boolean).join('\n');
  if (env && ENC_PASSWORD_MARKER_RE.test(text)) {
    const decrypted = await decryptGalleryPasswordToken(env, text);
    if (decrypted) return decrypted;
  }
  const extracted = extractDeliveryPassword(text);
  return extracted === '[protected]' ? '' : extracted;
}

function stripPasswordHistoryMarker(value = '') {
  return String(value || '')
    .replace(PASSWORD_HISTORY_MARKER_RE, '')
    .replace(ENC_PASSWORD_MARKER_RE, '')
    .trim();
}

function encodePasswordHistoryMarker(history = []) {
  try {
    const payload = encodeURIComponent(JSON.stringify(Array.isArray(history) ? history : []));
    return `[SS_PASSWORD_HISTORY:${payload}]`;
  } catch {
    return '[SS_PASSWORD_HISTORY:%5B%5D]';
  }
}

async function withPasswordHistoryMarker(value = '', history = [], plainPassword = '', env = null) {
  const clean = stripPasswordHistoryMarker(value);
  const markers = [];
  if (Array.isArray(history) && history.length > 0) {
    markers.push(encodePasswordHistoryMarker(history));
  }
  if (plainPassword && env) {
    const encToken = await encryptGalleryPasswordToken(env, plainPassword);
    if (encToken) markers.push(encToken);
  }
  if (!markers.length) return clean;
  return `${clean}\n\n${markers.join('\n')}`;
}

function parsePasswordHistoryValue(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function passwordHistoryFromGeneratedText(delivery = {}) {
  const text = [delivery.generated_text_instagram, delivery.generated_text_whatsapp].filter(Boolean).join('\n');
  const match = /\[SS_PASSWORD_HISTORY:([^\]]*)\]/.exec(text);
  if (!match?.[1]) return [];
  try {
    const parsed = JSON.parse(decodeURIComponent(match[1]));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function deliveryPasswordHistory(delivery = {}) {
  const direct = parsePasswordHistoryValue(delivery.password_history);
  return direct.length ? direct : passwordHistoryFromGeneratedText(delivery);
}

function deliveryShortCode(delivery = {}) {
  return cleanShortCode(delivery.short_code);
}

async function uniqueShortCode(env, context = {}) {
  for (let i = 0; i < 10; i += 1) {
    const candidate = await contextCode('short-code', SHORT_CODE_LENGTH, context, String(i));
    const existing = await getDeliveryByShortCode(env, candidate).catch(() => null);
    if (!existing) return candidate;
  }
  return randomShortCode();
}

async function generateGalleryPassword(context = {}, shortCode = '') {
  return contextCode('gallery-password', GALLERY_PASSWORD_LENGTH, context, `${shortCode}|${context.title || context.client_title || ''}`);
}

// Build a bag of human-readable date tokens for the /db search index.
//
// The stored value is a bare YYYY-MM-DD, but operators read the
// *visible* date pill ("2 Jun 2026") off a row and search for the
// pieces they see — "Jun", "June", "2026", "26", or one of the
// slash/spaced display forms. This helper emits every one of those
// forms as a single lowercase string so the existing search match
// (`[...].join(' ').toLowerCase().includes(q)`) picks them up with
// no change to the matching logic itself. Returns '' for blank /
// non-date values so it composes cleanly inside a join().
//
// Tokens emitted for 2026-06-02:
//   2026-06-02                       (raw ISO)
//   jun  june                        (month short / full)
//   2026  26                         (year / short year)
//   2  02                            (day / padded day)
//   6  06                            (month number / padded)
//   2 jun 2026   02 jun 2026         (compact pill forms)
//   2 june 2026                      (full-month form)
//   2/6/26   02/06/26   02 / 06 / 26 (slash display forms)
//   2/6/2026  02/06/2026             (slash + full year)
function dateSearchTokens(value) {
  const iso = String(value || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return '';
  const day = dt.getUTCDate();
  const month = dt.getUTCMonth() + 1;
  const year = dt.getUTCFullYear();
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const yy = String(year).slice(-2);
  const monShort = dt.toLocaleDateString('en-GB', { month: 'short' });
  const monFull = dt.toLocaleDateString('en-GB', { month: 'long' });
  return [
    iso,
    monShort, monFull,
    String(year), yy,
    String(day), dd,
    String(month), mm,
    `${day} ${monShort} ${year}`,
    `${dd} ${monShort} ${year}`,
    `${day} ${monFull} ${year}`,
    `${day}/${month}/${yy}`,
    `${dd}/${mm}/${yy}`,
    `${dd} / ${mm} / ${yy}`,
    `${day}/${month}/${year}`,
    `${dd}/${mm}/${year}`
  ].join(' ');
}

function deliveryMessageInput({
  title,
  clientName,
  folderName,
  eventDate,
  shortCode,
  password,
  deliveryDone = false
} = {}) {
  return {
    title: title ?? 'Ms.',
    clientName: clientName || '',
    folderName: String(folderName || '').trim() || 'TBA',
    eventDate,
    link: `${PUBLIC_SITE}/${String(shortCode || '').trim()}`,
    password: String(password || '').trim() || '(no password)',
    deliveryDone: deliveryDone === true
  };
}

async function getDeliveryByShortCode(env, code) {
  const target = cleanShortCode(code);
  if (!target) return null;
  try {
    const directRows = await supabaseFetch(
      env,
      `/rest/v1/deliveries?select=*&short_code=eq.${encodeURIComponent(target)}&order=created_at.desc&limit=1`
    );
    const direct = Array.isArray(directRows) ? directRows[0] : directRows;
    if (direct) return direct;
  } catch (error) {
    if (!isSchemaError(error)) throw error;
  }
  // No broader fallback scan: every delivery row has a normalized short_code
  // (checked against the live database), so a miss means the code is unknown.
  return null;
}

async function getDeliveryById(env, id) {
  const deliveryId = String(id || '').trim();
  if (!deliveryId) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=*&id=eq.${encodeURIComponent(deliveryId)}&limit=1`
  );
  return Array.isArray(rows) ? rows[0] : rows;
}

function cleanService(value) {
  const service = String(value || '').toLowerCase();
  return SERVICES.some((item) => item.key === service) ? service : '';
}

function cleanLogService(value) {
  const service = String(value || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return service.slice(0, 40);
}

function cleanLogEvent(value) {
  const eventType = String(value || 'button_click').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (eventType || 'button_click').slice(0, 40);
}

function normalizeUrl(value) {
  let v = String(value || '').trim();
  if (!v) return '';
  if (!/^https?:\/\//i.test(v) && /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:?#].*)?$/i.test(v)) v = `https://${v}`;
  try {
    const parsed = new URL(v);
    if (!/^https?:$/i.test(parsed.protocol)) return '';
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function cleanText(value = '', max = 240) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function titleCaseClientName(value = '') {
  return cleanText(value, 160)
    .toLowerCase()
    .replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (_, separator, letter) => separator + letter.toUpperCase());
}

function normalizeClientName(value = '') {
  return cleanText(value, 160)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeClientContact(value = '') {
  const raw = cleanText(value, 240).toLowerCase();
  // Treat common phone separators as presentation only for phone-like
  // values, so a pasted WhatsApp number and its formatted version match.
  if (/^\+?[\d\s()./-]+$/.test(raw)) {
    const compact = raw.replace(/[\s()./-]/g, '');
    const digits = compact.replace(/^\+/, '');
    if (/^08\d{8,10}$/.test(digits)) return '+62' + digits.slice(1);
    if (/^628\d{8,10}$/.test(digits)) return '+' + digits;
    return compact;
  }
  return raw
    .replace(/\s+/g, '')
    .replace(/[^\d+a-z@._-]/g, '')
    .trim();
}

function cleanClientTitle(value) {
  if (value === undefined || value === null) return 'Ms.';
  return cleanText(value, 20);
}

function cleanClientPayload(raw = {}) {
  const name = titleCaseClientName(raw.name ?? raw.client_name ?? raw.clientName);
  return {
    title: cleanClientTitle(raw.title ?? raw.client_title),
    name,
    contact: cleanText(raw.contact ?? raw.client_contact ?? raw.clientContact, 240),
    normalized_name: normalizeClientName(name)
  };
}

function isSchemaError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return message.includes('schema cache') || message.includes('column') || message.includes('relation') || message.includes('does not exist');
}

function uniqueIds(ids = []) {
  return [...new Set((Array.isArray(ids) ? ids : []).map((id) => String(id || '').trim()).filter(Boolean))];
}

function inFilter(ids = []) {
  return uniqueIds(ids).map((id) => encodeURIComponent(id)).join(',');
}

async function fetchClientById(env, id = '') {
  const cleanId = String(id || '').trim();
  if (!cleanId || cleanId.startsWith('legacy:')) return null;
  try {
    const rows = await supabaseFetch(env, `/rest/v1/clients?select=*&id=eq.${encodeURIComponent(cleanId)}&limit=1`);
    return Array.isArray(rows) ? rows[0] : rows;
  } catch (error) {
    if (isSchemaError(error)) return null;
    throw error;
  }
}

async function fetchClients(env) {
  try {
    const rows = await supabaseFetch(env, '/rest/v1/clients?select=*&order=updated_at.desc&limit=500');
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (isSchemaError(error)) return [];
    throw error;
  }
}

// Whether a contact value is "human-readable enough" to use as a
// duplicate-detection key. Client records store free-text contacts
// (phone, IG handle, IG URL, email), and older imports sometimes left
// junk values (timestamps, opaque
// ids, blanks). When the contact is not recognisably one of those
// shapes we refuse to treat it as a match key — otherwise two
// separate real people with the same name and the same blank
// contact would collapse into a single bucket on save. Mirrors
// the frontend isHumanReadableContact() in WorkspacePages.jsx so
// both surfaces apply the same rule.
function isHumanReadableContactValue(value = '') {
  const v = String(value || '').trim();
  if (!v) return false;
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) return false;
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return true; // email
  if (/^@[a-zA-Z0-9._]+$/.test(v)) return true; // @handle
  if (/instagram\.com\//i.test(v)) return true;
  if (/^(?=.*[a-zA-Z])[a-zA-Z0-9._]{2,30}$/.test(v)) return true; // bare handle
  const digits = v.replace(/[^\d]/g, '');
  if (digits.length >= 6 && /^\+?[\d\s\-().]+$/.test(v)) return true;
  return false;
}

async function findDuplicateClient(env, fields, currentId = '') {
  if (!fields.normalized_name) return null;
  // Refuse to match on non-human-readable contacts so two real
  // clients with the same name but no/blank/garbage contacts are
  // not collapsed. Only an exact match on a recognisable
  // phone/IG/email contact triggers duplicate detection.
  if (!isHumanReadableContactValue(fields.contact)) return null;
  let rows = [];
  try {
    rows = await supabaseFetch(env, `/rest/v1/clients?select=*&normalized_name=eq.${encodeURIComponent(fields.normalized_name)}&limit=50`);
  } catch (error) {
    if (isSchemaError(error)) return null;
    throw error;
  }
  const cleanCurrent = String(currentId || '').trim();
  const contact = normalizeClientContact(fields.contact);
  return (Array.isArray(rows) ? rows : []).find((client) => {
    if (String(client.id || '') === cleanCurrent) return false;
    return normalizeClientContact(client.contact) === contact;
  }) || null;
}

async function findOrCreateClient(env, raw = {}, preferredId = '') {
  const preferred = await fetchClientById(env, preferredId).catch(() => null);
  if (preferred?.id) return preferred;

  const fields = cleanClientPayload(raw);
  if (!fields.normalized_name) return null;

  try {
    const existingRows = await supabaseFetch(env, `/rest/v1/clients?select=*&normalized_name=eq.${encodeURIComponent(fields.normalized_name)}&limit=50`);
    const contact = normalizeClientContact(fields.contact);
    const existingList = Array.isArray(existingRows) ? existingRows : [];
    const existing = existingList.find((client) => normalizeClientContact(client.contact) === contact)
      || (!contact ? existingList.find((client) => !normalizeClientContact(client.contact)) : null);
    if (existing?.id) return existing;

    const rows = await supabaseFetch(env, '/rest/v1/clients', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        title: fields.title,
        name: fields.name,
        contact: fields.contact,
        normalized_name: fields.normalized_name,
        updated_at: new Date().toISOString()
      })
    });
    return Array.isArray(rows) ? rows[0] : rows;
  } catch (error) {
    if (isSchemaError(error)) return null;
    throw error;
  }
}

function requestMeta(request) {
  return {
    ip_address: request.headers.get('cf-connecting-ip') || '',
    country: request.cf?.country || request.headers.get('cf-ipcountry') || '',
    city: request.cf?.city || '',
    user_agent: request.headers.get('user-agent') || ''
  };
}

function clientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'local';
}

function sweepRateLimits(now = Date.now()) {
  if (now - lastRateLimitSweep < 5 * 60 * 1000) return;
  lastRateLimitSweep = now;
  for (const [key, item] of RATE_LIMITS.entries()) {
    if ((item.blockedUntil || item.resetAt || 0) < now) RATE_LIMITS.delete(key);
  }
}

function checkRateLimit(request, scope, rule = {}) {
  const now = Date.now();
  sweepRateLimits(now);
  const limit = Number(rule.limit) || 30;
  const windowMs = Number(rule.windowMs) || 60 * 1000;
  const blockMs = Number(rule.blockMs) || 10 * 60 * 1000;
  const key = `${scope}:${clientIp(request)}`;
  const item = RATE_LIMITS.get(key) || { count: 0, resetAt: now + windowMs, blockedUntil: 0 };
  if (item.blockedUntil && item.blockedUntil > now) {
    return { limited: true, retryAfter: Math.ceil((item.blockedUntil - now) / 1000) };
  }
  if (!item.resetAt || item.resetAt <= now) {
    item.count = 0;
    item.resetAt = now + windowMs;
    item.blockedUntil = 0;
  }
  item.count += 1;
  if (item.count > limit) {
    item.blockedUntil = now + blockMs;
    RATE_LIMITS.set(key, item);
    return { limited: true, retryAfter: Math.ceil(blockMs / 1000) };
  }
  RATE_LIMITS.set(key, item);
  return { limited: false, retryAfter: 0 };
}

function rateLimitedResponse(retryAfter = 60, asJson = true) {
  const headers = { 'Retry-After': String(Math.max(1, retryAfter)) };
  return asJson
    ? json({ error: 'Too many attempts. Please try again later.' }, 429, headers)
    : new Response('Too many attempts. Please try again later.', { status: 429, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function enforceRateLimit(request, scope, rule, asJson = true) {
  const result = checkRateLimit(request, scope, rule);
  return result.limited ? rateLimitedResponse(result.retryAfter, asJson) : null;
}

// Clear a rate-limit counter for a specific (scope, IP) pair. Used on
// successful auth so the owner doesn't accumulate failed-attempt
// pressure across legitimate sessions.
function clearRateLimit(request, scope) {
  RATE_LIMITS.delete(`${scope}:${clientIp(request)}`);
}

// Read-only lockout check. Returns whether (scope, IP) is currently
// blocked, WITHOUT incrementing the counter. Used so a successful
// password attempt never contributes toward its own lockout.
function checkLockout(request, scope) {
  const now = Date.now();
  const item = RATE_LIMITS.get(`${scope}:${clientIp(request)}`);
  if (!item || !item.blockedUntil || item.blockedUntil <= now) {
    return { limited: false, retryAfter: 0 };
  }
  return { limited: true, retryAfter: Math.ceil((item.blockedUntil - now) / 1000) };
}

// Record a single failed attempt against (scope, IP). Increments the
// in-window counter and arms the block window once the limit is
// exceeded. Successful attempts MUST NOT call this — see
// handleAdminCheck for the failure-only flow.
function recordFailure(request, scope, rule = {}) {
  const now = Date.now();
  sweepRateLimits(now);
  const limit = Number(rule.limit) || 30;
  const windowMs = Number(rule.windowMs) || 60 * 1000;
  const blockMs = Number(rule.blockMs) || 30 * 1000;
  const key = `${scope}:${clientIp(request)}`;
  const item = RATE_LIMITS.get(key) || { count: 0, resetAt: now + windowMs, blockedUntil: 0 };
  if (!item.resetAt || item.resetAt <= now) {
    item.count = 0;
    item.resetAt = now + windowMs;
    item.blockedUntil = 0;
  }
  item.count += 1;
  if (item.count > limit) {
    item.blockedUntil = now + blockMs;
  }
  RATE_LIMITS.set(key, item);
}




async function insertLog(env, request, deliveryId, eventType, service = null) {
  if (!deliveryId || !eventType) return;
  const meta = requestMeta(request);
  await supabaseFetch(env, '/rest/v1/delivery_access_logs', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      delivery_id: deliveryId,
      event_type: eventType,
      service,
      ...meta
    })
  }).catch(() => {});
}


async function getLatestDeliveryBySlug(env, slug) {
  const clean = cleanSlug(slug);
  if (!clean) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=*&base_slug=eq.${encodeURIComponent(clean)}&order=created_at.desc&limit=1`
  );
  return Array.isArray(rows) ? rows[0] : null;
}

async function getDeliveryByLookup(env, value) {
  const shortCode = cleanShortCode(value);
  if (shortCode) return getDeliveryByShortCode(env, shortCode);
  return getLatestDeliveryBySlug(env, value);
}

function explicitShortCode(delivery = {}) {
  return cleanShortCode(delivery.short_code)
    || shortCodeFromText(delivery.generated_text_whatsapp)
    || shortCodeFromText(delivery.generated_text_instagram);
}

function shouldBlockFolderSlug(delivery = {}) {
  if (!delivery) return false;
  const hasPassword = String(delivery.password_hash || delivery.password || '').trim()
    || hasStoredDeliveryPassword(delivery);
  return !!(explicitShortCode(delivery) && hasPassword);
}

async function getLinksByDeliveryId(env, deliveryId) {
  if (!deliveryId) return [];
  const rows = await supabaseFetch(
    env,
    `/rest/v1/delivery_links?select=*&delivery_id=eq.${encodeURIComponent(deliveryId)}&order=created_at.asc`
  );
  return Array.isArray(rows) ? rows : [];
}

async function hasEditingSessionForDelivery(env, delivery = {}) {
  const deliveryId = String(delivery?.id || '').trim();
  if (!deliveryId) return false;
  try {
    const byDelivery = await supabaseFetch(
      env,
      `/rest/v1/cull_sessions?select=id&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=1`
    );
    if (Array.isArray(byDelivery) && byDelivery.length > 0) return true;
  } catch {
    return false;
  }
  const eventKey = String(delivery?.event_key || '').trim();
  if (!eventKey) return false;
  try {
    const sessionId = String(delivery?.session_id || '').trim();
    const sessionFilter = sessionId
      ? `&booking_session_id=eq.${encodeURIComponent(sessionId)}`
      : '&booking_session_id=is.null';
    const byEvent = await supabaseFetch(
      env,
      `/rest/v1/cull_sessions?select=id&event_key=eq.${encodeURIComponent(eventKey)}${sessionFilter}&limit=1`
    );
    return Array.isArray(byEvent) && byEvent.length > 0;
  } catch {
    return false;
  }
}

async function publicDeliveryPayload(env, delivery) {
  const [rows, invoice, hasEditingSession, highlightRows] = await Promise.all([
    getLinksByDeliveryId(env, delivery.id),
    findInvoiceForDelivery(env, delivery).catch(() => null),
    hasEditingSessionForDelivery(env, delivery).catch(() => false),
    loadHighlightsForDelivery(env, delivery.id).catch(() => []),
  ]);
  const links = SERVICES.map((service) => {
    const row = rows.find((item) => item.service === service.key);
    const openUrl = row?.original_url
      ? `/api/open-link?deliveryId=${encodeURIComponent(delivery.id)}&service=${encodeURIComponent(service.key)}`
      : '';
    return {
      service: service.key,
      label: service.label,
      url: openUrl,
      openUrl,
      link_done: row ? !!row.link_done : false
    };
  });
  const lookupSlug = explicitShortCode(delivery) || delivery.base_slug || '';
  const activeGuestCode = delivery.guest_enabled ? cleanGuestCode(delivery.guest_code) : '';

  return {
    delivery: {
      id: delivery.id,
      shortCode: explicitShortCode(delivery) || '',
      title: delivery.title,
      clientName: delivery.client_name,
      folderName: delivery.folder_name,
      baseSlug: delivery.base_slug,
      eventDate: delivery.event_date || invoice?.event_date || '',
      hasEditingSession: Boolean(hasEditingSession),
      delivery_done: !!delivery.delivery_done,
      deliveryDone: !!delivery.delivery_done,
      passwordSetByClient: Boolean(delivery.password_set_by_client),
      guestShare: activeGuestCode
        ? { enabled: true, code: activeGuestCode, path: `/s/${activeGuestCode}` }
        : { enabled: false, code: '', path: '' }
    },
    links,
    highlights: (Array.isArray(highlightRows) ? highlightRows : []).map((row) =>
      serializeDeliveryHighlight(row, lookupSlug, false)
    ),
    invoice: invoiceSummary(invoice)
  };
}

async function guestDeliveryPayload(env, delivery, guestCode) {
  const [rows, highlightRows] = await Promise.all([
    getLinksByDeliveryId(env, delivery.id),
    loadHighlightsForDelivery(env, delivery.id).catch(() => []),
  ]);
  const links = SERVICES.map((service) => {
    const row = rows.find((item) => item.service === service.key);
    const openUrl = row?.original_url
      ? `/api/open-link?deliveryId=${encodeURIComponent(delivery.id)}&service=${encodeURIComponent(service.key)}`
      : '';
    return {
      service: service.key,
      label: service.label,
      url: openUrl,
      openUrl,
      link_done: row ? !!row.link_done : false
    };
  });

  // Strict guest-only read-only projection: zero invoice, zero prices,
  // zero payment proofs, zero print selection, zero private shortCode.
  return {
    guestMode: true,
    delivery: {
      id: delivery.id,
      title: delivery.title,
      clientName: delivery.client_name,
      folderName: delivery.folder_name,
      eventDate: delivery.event_date || '',
      delivery_done: !!delivery.delivery_done,
      deliveryDone: !!delivery.delivery_done
    },
    links,
    highlights: (Array.isArray(highlightRows) ? highlightRows : []).map((row) =>
      serializeDeliveryHighlight(row, '', false, guestCode)
    )
  };
}

function invoiceDeliveryScore(invoice = {}, delivery = {}) {
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const deliveryId = String(delivery.id || '');
  const deliveryEventKey = String(delivery.event_key || '');
  const invoiceEventKey = String(invoice.event_key || data.event_key || '');
  const deliveryClientId = String(delivery.client_id || '');
  const invoiceClientId = String(invoice.client_id || '');
  const deliveryName = normalizeClientName(delivery.client_name || '');
  const invoiceName = normalizeClientName(invoice.client_name || '');
  const deliveryDate = String(delivery.event_date || '');
  const invoiceDate = String(invoice.event_date || '');

  if (deliveryId && String(data.delivery_id || '') === deliveryId) return 100;
  if (deliveryEventKey && invoiceEventKey && deliveryEventKey === invoiceEventKey) return 90;
  // If both carry an explicit event_key (or delivery_id) and they differ,
  // they are separate events on the same day (e.g. Morning vs Evening)
  // and must never cross-match by date alone.
  if (deliveryId && data.delivery_id && String(data.delivery_id) !== deliveryId) return 0;
  if (deliveryEventKey && invoiceEventKey && deliveryEventKey !== invoiceEventKey) return 0;
  if (!deliveryEventKey && !invoiceEventKey) {
    if (deliveryClientId && invoiceClientId && deliveryClientId === invoiceClientId && deliveryDate && invoiceDate && deliveryDate === invoiceDate) return 80;
    if (deliveryName && invoiceName && deliveryName === invoiceName && deliveryDate && invoiceDate && deliveryDate === invoiceDate) return 70;
  }
  return 0;
}

function invoiceRecordType(invoice = {}) {
  if (!invoice || typeof invoice !== 'object') return 'client';
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const type = String(invoice.invoice_type || data.invoiceType || '').trim().toLowerCase();
  return type === 'vendor' ? 'vendor' : 'client';
}


function deliveryInvoiceAudience(delivery = {}, exactRows = []) {
  const explicit = String(delivery.type || '').trim().toLowerCase();
  if (explicit === 'vendor' || explicit === 'client') return explicit;
  const hasVendorExact = (Array.isArray(exactRows) ? exactRows : []).some((row) => invoiceRecordType(row) === 'vendor');
  const hasClientExact = (Array.isArray(exactRows) ? exactRows : []).some((row) => invoiceRecordType(row) !== 'vendor');
  if (hasVendorExact && !hasClientExact) return 'vendor';
  if (hasClientExact && !hasVendorExact) return 'client';
  // Vendor deliveries created via /l intentionally store an empty honorific title (''),
  // whereas client deliveries carry an honorific ('Ms.', 'Mr.', 'Mrs.', 'Family').
  if (Object.prototype.hasOwnProperty.call(delivery || {}, 'title') && String(delivery.title ?? '').trim() === '') {
    return 'vendor';
  }
  return 'client';
}

function isVendorScopedDelivery(delivery = {}, client = null, linkedInvoice = null) {
  if (!delivery || typeof delivery !== 'object') return false;
  const explicit = String(delivery.type || '').trim().toLowerCase();
  if (explicit === 'vendor') return true;
  if (linkedInvoice && invoiceRecordType(linkedInvoice) === 'vendor') return true;
  // Vendor deliveries share the parent client's client_id for event grouping,
  // but intentionally omit the honorific title ('') while the client has one.
  const hasExplicitEmptyTitle = typeof delivery.title === 'string' && delivery.title.trim() === '';
  const clientHasTitle = Boolean(String(client?.title || '').trim());
  if (hasExplicitEmptyTitle && clientHasTitle) return true;
  return false;
}

async function findInvoiceForDelivery(env, delivery = {}) {
  const deliveryId = String(delivery.id || '').trim();
  if (!deliveryId) return null;

  let exactRows = [];
  try {
    exactRows = await supabaseFetch(
      env,
      `/rest/v1/invoices?select=*&invoice_data->>delivery_id=eq.${encodeURIComponent(deliveryId)}&order=updated_at.desc&limit=10`
    );
    exactRows = Array.isArray(exactRows) ? exactRows : [exactRows].filter(Boolean);
    const audience = deliveryInvoiceAudience(delivery, exactRows);
    const exact = exactRows.find((row) => invoiceRecordType(row) === audience);
    if (exact) return exact;
  } catch (error) {
    if (!isSchemaError(error)) console.warn('[public-invoice] jsonb delivery lookup failed:', error?.message || error);
  }

  const audience = deliveryInvoiceAudience(delivery, exactRows);
  const deliveryEventKey = String(delivery.event_key || '').trim();
  if (deliveryEventKey) {
    const eventKeyRows = [];
    const addEventKeyRows = (rows) => {
      (Array.isArray(rows) ? rows : [rows].filter(Boolean)).forEach((row) => eventKeyRows.push(row));
    };
    addEventKeyRows(await supabaseFetch(
      env,
      `/rest/v1/invoices?select=*&event_key=eq.${encodeURIComponent(deliveryEventKey)}&order=updated_at.desc&limit=10`
    ).catch(() => []));
    addEventKeyRows(await supabaseFetch(
      env,
      `/rest/v1/invoices?select=*&invoice_data->>event_key=eq.${encodeURIComponent(deliveryEventKey)}&order=updated_at.desc&limit=10`
    ).catch(() => []));
    const exactEvent = eventKeyRows.find((row) => invoiceRecordType(row) === audience);
    if (exactEvent) return exactEvent;
  }

  const candidates = [];
  const seen = new Set();
  const addRows = (rows) => {
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const id = String(row?.id || '');
      if (!id || seen.has(id)) return;
      if (invoiceRecordType(row) !== audience) return;
      seen.add(id);
      candidates.push(row);
    });
  };

  const clientId = String(delivery.client_id || '').trim();
  if (clientId) {
    addRows(await supabaseFetch(
      env,
      `/rest/v1/invoices?select=*&client_id=eq.${encodeURIComponent(clientId)}&order=updated_at.desc&limit=50`
    ).catch(() => []));
  }

  const clientName = String(delivery.client_name || '').trim();
  if (clientName) {
    addRows(await supabaseFetch(
      env,
      `/rest/v1/invoices?select=*&client_name=eq.${encodeURIComponent(clientName)}&order=updated_at.desc&limit=50`
    ).catch(() => []));
  }

  if (!candidates.length) return null;

  // Confident match: explicit delivery link (100), event key (90), or a
  // client_id/name match that ALSO agrees on event_date (80/70). These
  // are safe to expose publicly without further checks.
  const confident = candidates
    .map((invoice) => ({ invoice, score: invoiceDeliveryScore(invoice, delivery) }))
    .filter((item) => item.score >= 70)
    .sort((a, b) => b.score - a.score)[0]?.invoice;
  if (confident) return confident;

  // Do not fall back to "newest invoice for this client" or to a
  // client-only match. When clients have multiple event dates, public
  // delivery pages must either match the delivery_id/event_key or agree
  // on client_id/name plus event_date.
  return null;
}

function buildClientSummaries(clientRows = [], invoices = [], deliveries = [], q = '') {
  const byId = new Map();
  const byNormalized = new Map();
  const legacy = new Map();

  const makeSummary = (source, seed = {}) => ({
    id: source === 'client' ? String(seed.id || '') : `legacy:${seed.normalized_name || 'unknown'}`,
    client_id: source === 'client' ? String(seed.id || '') : '',
    source,
    title: cleanClientTitle(seed.title || seed.client_title),
    name: cleanText(seed.name || seed.client_name || 'Client', 160),
    contact: cleanText(seed.contact || seed.client_contact || '', 240),
    normalized_name: seed.normalized_name || normalizeClientName(seed.name || seed.client_name),
    updated_at: seed.updated_at || seed.created_at || '',
    vault_enabled: source === 'client' ? Boolean(seed.vault_enabled) : false,
    vault_code: source === 'client' ? (cleanVaultCode(seed.vault_code) || '') : '',
    has_passcode: source === 'client' ? Boolean(String(seed.vault_passcode_hash || '').trim()) : false,
    vault_version: source === 'client' ? clientVaultVersion(seed) : 1,
    invoice_count: 0,
    delivery_count: 0,
    invoice_ids: [],
    delivery_ids: [],
  });

  (Array.isArray(clientRows) ? clientRows : []).forEach((client) => {
    const summary = makeSummary('client', client);
    if (!summary.client_id || !summary.normalized_name) return;
    byId.set(summary.client_id, summary);
    if (!byNormalized.has(summary.normalized_name)) byNormalized.set(summary.normalized_name, summary);
  });

  // Bucketing for invoice/delivery rows. Either lands in an
  // existing real client bucket (by client_id or normalized_name)
  // or creates a `legacy:<name>` bucket so old rows that pre-date
  // the typed client_id column still group under their name. This
  // is the path that fuels the Clients tab on /db.
  const bucketFor = (record) => {
    const clientId = String(record.client_id || '').trim();
    if (clientId && byId.has(clientId)) return byId.get(clientId);
    const normalized = normalizeClientName(record.client_name || record.name);
    if (!normalized) return null;
    if (byNormalized.has(normalized)) return byNormalized.get(normalized);
    if (!legacy.has(normalized)) legacy.set(normalized, makeSummary('legacy', { ...record, normalized_name: normalized }));
    const summary = legacy.get(normalized);
    if (!summary.contact && record.client_contact) summary.contact = cleanText(record.client_contact, 240);
    if (!summary.updated_at || new Date(record.updated_at || record.created_at || 0) > new Date(summary.updated_at || 0)) {
      summary.updated_at = record.updated_at || record.created_at || summary.updated_at;
    }
    return summary;
  };

  // Event dates per client, kept in a side map keyed by the summary
  // object so they feed the search index WITHOUT bloating the
  // `clients` payload returned to the frontend (which computes its
  // own pill dates from invoices/deliveries). These are exactly the
  // event_dates that drive the visible date pill on a client row, so
  // searching the pill text ("Jun", "2026", "02/06/26", …) matches.
  const eventDatesBySummary = new Map();
  const extraTextsBySummary = new Map();
  const extraContactsBySummary = new Map();
  const noteEventDate = (summary, value) => {
    const iso = String(value || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
    let set = eventDatesBySummary.get(summary);
    if (!set) { set = new Set(); eventDatesBySummary.set(summary, set); }
    set.add(iso);
  };
  const noteExtraText = (summary, value) => {
    const str = String(value || '').trim();
    if (!str) return;
    let set = extraTextsBySummary.get(summary);
    if (!set) { set = new Set(); extraTextsBySummary.set(summary, set); }
    set.add(str);
  };
  const noteExtraContact = (summary, value) => {
    const str = String(value || '').trim();
    if (!str) return;
    let set = extraContactsBySummary.get(summary);
    if (!set) { set = new Set(); extraContactsBySummary.set(summary, set); }
    set.add(str);
  };

  (Array.isArray(invoices) ? invoices : []).forEach((invoice) => {
    const summary = bucketFor(invoice);
    if (!summary) return;
    summary.invoice_count += 1;
    summary.invoice_ids.push(String(invoice.id));
    if (!summary.contact && invoice.client_contact) summary.contact = cleanText(invoice.client_contact, 240);
    noteEventDate(summary, invoice.event_date);
    noteEventDate(summary, invoice.invoice_date);
    noteExtraContact(summary, invoice.client_contact);
    noteExtraText(summary, invoice.client_name);
    noteExtraText(summary, invoice.venue);
    noteExtraText(summary, invoice.status);
    const invData = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
    noteExtraText(summary, invData.folderName || invData.folder_name);
    noteExtraText(summary, invData.eventName || invData.event_name || invData.title);
  });

  (Array.isArray(deliveries) ? deliveries : []).forEach((delivery) => {
    const summary = bucketFor(delivery);
    if (!summary) return;
    summary.delivery_count += 1;
    summary.delivery_ids.push(String(delivery.id));
    noteEventDate(summary, delivery.event_date);
    noteExtraText(summary, delivery.folder_name);
    noteExtraText(summary, delivery.base_slug);
    noteExtraText(summary, delivery.short_code);
    noteExtraText(summary, delivery.client_name);
  });

  const query = String(q || '').trim().toLowerCase();
  return [...byId.values(), ...legacy.values()]
    .filter((client) => {
      const invoiceCount = Number(client.invoice_count || 0);
      const deliveryCount = Number(client.delivery_count || 0);
      const hasCrmHistory = invoiceCount > 0 || deliveryCount > 0;

      // Legacy buckets are denormalized stubs — only keep them
      // when they actually carry CRM history. (Construction also
      // enforces this since legacy buckets are only created from
      // invoice/delivery rows above.)
      if (client.source === 'legacy') return hasCrmHistory;

      return true;
    })
    .filter((client) => {
      if (!query) return true;
      const haystack = buildDbSearchHaystack(
        [
          client.title,
          client.name,
          client.normalized_name,
          client.invoice_count,
          client.delivery_count,
          ...[...(extraTextsBySummary.get(client) || [])],
          [...(eventDatesBySummary.get(client) || [])].map(dateSearchTokens).join(' '),
        ],
        [
          client.contact,
          ...[...(extraContactsBySummary.get(client) || [])],
        ],
      );
      return matchesDbSearch(haystack, query);
    })
    .sort((a, b) => (Date.parse(b.updated_at || '') || 0) - (Date.parse(a.updated_at || '') || 0))
    .slice(0, 300);
}

function clientMatchKeys(record = {}) {
  const keys = [];
  const clientId = String(record.client_id || '').trim();
  const normalized = normalizeClientName(record.client_name || record.name);
  if (clientId) keys.push(`id:${clientId}`);
  if (normalized) keys.push(`name:${normalized}`);
  return keys;
}

function latestByClientKey(records = []) {
  const map = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    clientMatchKeys(record).forEach((key) => {
      if (!map.has(key)) map.set(key, record);
    });
  });
  return map;
}

function relatedByClientKey(record = {}, map = new Map()) {
  for (const key of clientMatchKeys(record)) {
    if (map.has(key)) return map.get(key);
  }
  return null;
}

function invoiceSummary(invoice = null) {
  if (!invoice?.id) return null;
  return {
    id: invoice.id,
    client_name: invoice.client_name || '',
    client_title: invoice.client_title || '',
    invoice_date: invoice.invoice_date || '',
    event_date: invoice.event_date || '',
    status: invoice.status || '',
    updated_at: invoice.updated_at || ''
  };
}

function deliverySummary(delivery = null) {
  if (!delivery?.id) return null;
  const shortCode = deliveryShortCode(delivery);
  const shortPath = shortCode ? `/${shortCode}` : '';
  return {
    id: delivery.id,
    client_name: delivery.client_name || '',
    folder_name: delivery.folder_name || '',
    delivery_year: delivery.delivery_year || '',
    delivery_month: delivery.delivery_month || '',
    base_slug: delivery.base_slug || '',
    short_code: shortCode,
    delivery_url: shortPath,
    short_url: shortPath
  };
}

async function patchRowsByIds(env, table, ids = [], payload = {}, clientId = '') {
  const cleanIds = uniqueIds(ids);
  if (!cleanIds.length) return [];
  const path = `/rest/v1/${table}?id=in.(${inFilter(cleanIds)})`;
  const withClient = clientId ? { ...payload, client_id: clientId } : payload;
  try {
    const rows = await supabaseFetch(env, path, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(withClient)
    });
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (!clientId || !isSchemaError(error)) throw error;
    const rows = await supabaseFetch(env, path, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(payload)
    });
    return Array.isArray(rows) ? rows : [];
  }
}

async function patchRowsByClientId(env, table, clientId = '', payload = {}) {
  if (!clientId) return [];
  try {
    const rows = await supabaseFetch(env, `/rest/v1/${table}?client_id=eq.${encodeURIComponent(clientId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(payload)
    });
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (isSchemaError(error)) return [];
    throw error;
  }
}

function shellStyles() {
  return `
    @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@300;400;500;600;700&display=swap');
    :root{
      color-scheme:light;
      --bg:#F6F6F3;--bg2:#F6F6F3;--card:#FFFFFF;--solid:#ffffff;--field:#f8f8f6;
      --ink:#1f1a17;--soft:#69645f;--muted:#98928b;--line:#e4e2dc;--line2:#d6d3cc;
      --accent:#5f95f5;--accent2:#4f86ee;--accentSoft:rgba(95,149,245,.12);--disabled:#e5ded3;
      --green:#357f58;--danger:#bc3b42;--shadow:0 30px 90px rgba(30,30,28,.10);--shadow2:0 12px 34px rgba(30,30,28,.07);
      --glow1:rgba(255,255,255,.66);--glow2:rgba(212,205,188,.08);--grain:rgba(80,64,44,.028);
    }
    @media(prefers-color-scheme:dark){
      :root{
        color-scheme:dark;--bg:#11110F;--bg2:#11110F;--card:#171613;--solid:#1c1b17;--field:#141310;
        --ink:#f4eee5;--soft:#b8aea2;--muted:#8f8579;--line:#2b2823;--line2:#3a352e;
        --accent:#8ab4f8;--accent2:#5f95f5;--accentSoft:rgba(138,180,248,.16);--disabled:#2f2b26;
        --green:#77d5a4;--danger:#ff737a;--shadow:0 30px 90px rgba(0,0,0,.36);--shadow2:0 14px 40px rgba(0,0,0,.24);
        --glow1:rgba(138,180,248,.05);--glow2:rgba(66,133,244,.08);--grain:rgba(245,249,255,.026);
      }
    }
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;min-height:100%}
    body{
      min-height:100dvh;font-family:"Cormorant Garamond","Times New Roman",Georgia,serif;font-weight:500;color:var(--ink);
      background:var(--bg);
      padding:18px;overflow-x:hidden;
    }
    body:before{display:none}
    a{color:inherit}
    .wrap{position:relative;z-index:1;max-width:1160px;margin:0 auto}
    .center{display:grid;place-items:center;min-height:calc(100dvh - 36px)}
    .top{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:18px}
    .logo-link{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;background:transparent;border:0;border-radius:0;padding:0;box-shadow:none;transition:transform .15s ease,opacity .15s ease}
    .logo-link:hover{transform:translateY(-1px);opacity:.9}
    .logo{display:block;width:min(240px,66vw);height:auto;object-fit:contain}
    .logo.hero{width:min(480px,84vw)}
    .logo.compact{width:min(190px,48vw)}
    .top .logo{width:min(190px,48vw)}
    @media(prefers-color-scheme:dark){.logo,.home-logo{filter:brightness(0) invert(1) sepia(.08) saturate(.7);opacity:.92}}
    .pill{border:1px solid var(--line);background:var(--card);border-radius:999px;padding:10px 14px;color:var(--soft);font-size:13px;font-weight:750}
    .panel,.card{background:var(--card);border:1px solid var(--line);box-shadow:var(--shadow);border-radius:36px;padding:26px;backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);-webkit-backface-visibility:hidden;backface-visibility:hidden;-webkit-transform:translateZ(0);transform:translateZ(0)}
    .card{width:min(100%,560px);margin-inline:auto}
    .lift{transform:translateY(-18px)}
    h1,h2,h3{margin:0;letter-spacing:-.04em}
    h1{font-size:clamp(30px,5vw,48px);line-height:1.02;margin-bottom:10px}
    h2{font-size:25px}
    h3{font-size:16px}
    p{margin:0;color:var(--soft);line-height:1.55}
    .sub{margin-bottom:20px}
    .tiny{font-size:12px;color:var(--muted);margin-top:20px;text-align:center}
    .hero-card{text-align:center;width:min(100%,820px);padding:40px 34px}
    .hero-copy{font-size:17px;max-width:580px;margin:0 auto;color:var(--soft)}
    .cta-row{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:26px}
    .micro{font-size:12px;color:var(--muted);margin-top:20px}
    .field{margin-top:18px}
    label{display:block;font-size:13px;font-weight:760;margin:0 0 8px;color:var(--ink)}
    input,textarea{width:100%;border:1px solid var(--line);background:var(--field);color:var(--ink);border-radius:20px;padding:15px 16px;font-size:16px;outline:none}
    input:focus,textarea:focus{border-color:var(--accent);box-shadow:0 0 0 5px var(--accentSoft)}
    .password-wrap{position:relative}
    .password-wrap input{padding-right:56px}
    .eye-btn{position:absolute;right:14px;top:50%;transform:translateY(-50%);width:24px;height:24px;min-height:24px;padding:0;border:0;border-radius:0;background:transparent;display:grid;place-items:center;cursor:pointer;color:var(--soft);box-shadow:none;-webkit-appearance:none;appearance:none}
    .eye-btn svg{width:24px;height:24px;stroke:currentColor;fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
    .eye-btn:hover{color:var(--ink);background:transparent}
    button:not(.eye-btn),.btn{border:0;border-radius:999px;min-height:54px;padding:15px 20px;font:800 16px/1 inherit;cursor:pointer;text-decoration:none;display:flex;align-items:center;justify-content:center;text-align:center;gap:8px;transition:transform .15s ease,opacity .15s ease,background .15s ease,box-shadow .15s ease}
    .primary{color:#fff;background:var(--accent);box-shadow:0 14px 28px rgba(30,30,28,.12)}
    .ghost{background:var(--solid);color:var(--ink);border:1px solid var(--line)}
    .danger{background:#a93f40;color:#fff;box-shadow:0 14px 28px rgba(169,63,64,.16)}
    button:not(.eye-btn):hover,.btn:hover{transform:translateY(-1px)}
    button:not(.eye-btn):active,.btn:active{transform:translateY(0) scale(.99)}
    .links{display:none;margin-top:18px;gap:12px;flex-direction:column}
    .links.ready{display:flex}
    .service{border:1px solid var(--line);background:var(--solid);color:var(--ink);justify-content:center;text-align:center;width:100%}
    .service.active{background:var(--accent);color:#fff}
    .service.disabled{cursor:not-allowed;background:var(--disabled);color:var(--muted);opacity:.78}
    .status{min-height:20px;margin-top:14px;font-size:13px;font-weight:750;color:var(--soft)}
    .status.ok{color:var(--green)}
    .status.err{color:var(--danger)}
    .hidden{display:none!important}
    .grid{display:grid;grid-template-columns:340px 1fr;gap:14px}
    .search{width:100%;margin-bottom:12px}
    .list{display:flex;flex-direction:column;gap:10px;max-height:calc(100dvh - 168px);overflow:auto;scrollbar-width:none}
    .list::-webkit-scrollbar{display:none}
    .item-row{display:grid;grid-template-columns:1fr 42px;gap:8px;align-items:stretch}
    .item{border:1px solid var(--line);background:var(--solid);border-radius:20px;padding:14px;text-align:left;cursor:pointer;color:var(--ink);width:100%;min-height:auto;display:block}
    .item.active{border-color:var(--accent);box-shadow:0 0 0 4px rgba(95,149,245,.12)}
    .item b{display:block;font-size:15px}
    .item span{font-size:12px;color:var(--soft)}
    .more{border:1px solid var(--line)!important;background:var(--solid)!important;color:var(--soft)!important;border-radius:18px!important;min-height:auto!important;padding:0!important;font-size:22px!important;line-height:1!important;box-shadow:none!important}
    .more:hover{color:var(--danger)!important;background:rgba(188,59,66,.08)!important}
    .copyable{cursor:pointer;transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
    .copyable:hover{border-color:var(--accent);box-shadow:0 0 0 4px var(--accentSoft);transform:translateY(-1px)}
    .copy-note{font-size:11px;color:var(--muted);font-weight:750;margin-left:8px}
    .detail{min-height:calc(100dvh - 126px)}
    .chips{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
    .chip{border:1px solid var(--line);background:var(--solid);border-radius:999px;padding:8px 11px;font-size:12px;color:var(--soft)}
    .chip.ok{color:var(--green)}
    .box{border:1px solid var(--line);background:var(--solid);border-radius:22px;padding:14px;margin-top:12px}
    .row{display:flex;gap:10px;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--line)}
    .row:last-child{border-bottom:0}
    .row small{color:var(--soft)}
    pre{white-space:pre-wrap;word-break:break-word;margin:0;color:var(--soft);font-family:"Cormorant Garamond","Times New Roman",Georgia,serif;font-weight:500;font-size:13px;line-height:1.45}
    .toolbar{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
    @media(max-width:800px){.grid{grid-template-columns:1fr}.detail{min-height:auto}.list{max-height:40dvh}.top{align-items:flex-start}.top .logo,.logo.compact{width:min(180px,54vw)}}
    @media(max-width:480px){body{padding:14px}.card,.panel{border-radius:30px;padding:22px}.hero-card{padding:30px 22px}.logo.hero{width:min(430px,88vw)}.cta-row .btn{width:100%}.lift{transform:translateY(-10px)}}
  `;
}

function animateAssets() {
  return `<link rel="stylesheet" href="/animate.css">
    <script src="/animate.js"></script>`;
}


async function handleAdminCheck(request, env) {
  const body = await request.json().catch(() => ({}));
  if (body.logout === true) {
    const expectedExpiry = Number(body.expiresAt);
    if (Number.isSafeInteger(expectedExpiry) && expectedExpiry > 0) {
      const rawParts = getCookie(request, ADMIN_SESSION_COOKIE).split('.');
      const cookieExpiry = rawParts[0] === 'v2' ? Number(rawParts[2]) : Number(rawParts[0]);
      // A delayed logout from an older tab must not clear a newer login.
      if (cookieExpiry !== expectedExpiry) {
        return json({ ok: true, loggedOut: false }, 200);
      }
    }
    return json({ ok: true, loggedOut: true }, 200, { 'Set-Cookie': clearAdminSessionCookie() });
  }

  const password = String(body.password || '').trim();

  // Sliding revalidation: renew the signed session cookie on active return
  // (60-minute sliding window capped at ADMIN_SESSION_MAX_AGE_MS = 12h from initial login).
  if (!password) {
    const session = await verifyAdminSessionCookiePayload(request, env);
    if (session.valid && (Date.now() - session.issuedAt) < ADMIN_SESSION_MAX_AGE_MS) {
      const renewed = await createAdminSessionData(env, session.issuedAt);
      return json({ ok: true, expiresAt: renewed.expiresAt }, 200, { 'Set-Cookie': renewed.cookie });
    }
    return json(
      { error: 'Unauthorized.' },
      401,
      { 'Set-Cookie': clearAdminSessionCookie() }
    );
  }

  const lockout = checkLockout(request, 'admin-check');
  if (lockout.limited) return rateLimitedResponse(lockout.retryAfter);

  if (!(await verifyAdminPassword(env, password))) {
    recordFailure(request, 'admin-check', { limit: 4, windowMs: 5 * 60 * 1000, blockMs: 15 * 60 * 1000 });
    return json({ error: 'Unauthorized.' }, 401);
  }

  clearRateLimit(request, 'admin-check');
  const { cookie, expiresAt } = await createAdminSessionData(env);
  return json({ ok: true, expiresAt }, 200, { 'Set-Cookie': cookie });
}

async function handleSave(request, env) {
  const body = await request.json();
  const adminPassword = String(body.adminPassword || '').trim();
  if (!(await verifyAdminRequest(request, env, adminPassword))) return json({ error: 'Unauthorized.' }, 401);
  const links = Array.isArray(body.links) ? body.links : [];
  const cleanLinks = links
    .map((link) => {
      let isDone = false;
      if (typeof link.link_done === 'boolean') isDone = link.link_done;
      else if (typeof link.linkDone === 'boolean') isDone = link.linkDone;
      else if (typeof link.done === 'boolean') isDone = link.done;
      else if (link.link_done === 'true' || link.linkDone === 'true' || link.done === 'true') isDone = true;
      return {
        service: cleanService(link.service),
        originalUrl: normalizeUrl(link.originalUrl || link.original_url || link.url),
        link_done: isDone
      };
    })
    .filter((link) => link.service && link.originalUrl);

  const baseSlug = cleanSlug(body.baseSlug);
  if (!body.clientName || !body.folderName || !baseSlug) {
    return json({ error: 'Missing required delivery data.' }, 400);
  }

  const deliveryYear = Number(body.deliveryYear) || new Date().getFullYear();
  const deliveryMonth = Number(body.deliveryMonth) || new Date().getMonth() + 1;
  const deliveryContext = { ...body, baseSlug };
  const shortCode = await uniqueShortCode(env, deliveryContext);
  const password = await generateGalleryPassword(deliveryContext, shortCode);
  const deliveryUrl = `/${shortCode}`;
  const messageInput = deliveryMessageInput({
    title: body.title ?? 'Ms.',
    clientName: body.clientName,
    folderName: body.folderName,
    eventDate: body.eventDate,
    shortCode,
    password
  });
  const generatedText = buildDeliveryMessage(messageInput);
  const redactedMessage = buildDeliveryMessage({ ...messageInput, password: '[protected]' });
  const storedGeneratedTextWa = redactedMessage;
  const storedGeneratedTextIg = await withPasswordHistoryMarker(redactedMessage, [], password, env);
  const passwordSecurity = await hashGalleryPassword(password);
  const invoiceId = String(body.invoiceId || '').trim();
  let linkedInvoice = null;
  if (invoiceId) {
    linkedInvoice = await supabaseFetch(env, `/rest/v1/invoices?select=*&id=eq.${encodeURIComponent(invoiceId)}&limit=1`)
      .then((rows) => Array.isArray(rows) ? rows[0] : rows)
      .catch(() => null);
  }
  // Stable parent clients.id forwarded from /db's Create Events
  // sheet (or /inv when an invoice originated there). When set, it
  // takes priority over the linked invoice's client_id and acts as
  // the preferredId for findOrCreateClient — guaranteeing that a
  // new delivery saved from a selected /db client attaches to THAT
  // exact clients row instead of name+contact-matching its way to
  // a duplicate sibling. fetchClientById inside findOrCreateClient
  // already validates the id, so a stale/unknown value falls
  // through to the legacy name+contact lookup safely.
  const handoffClientId = String(body.clientId || '').trim().slice(0, 80);
  const preferredClientId = handoffClientId || String(linkedInvoice?.client_id || '').trim();
  const client = await findOrCreateClient(env, {
    title: (linkedInvoice?.client_title || body.title) ?? 'Ms.',
    name: linkedInvoice?.client_name || body.clientName,
    contact: linkedInvoice?.client_contact || ''
  }, preferredClientId);
  const clientId = client?.id ? String(client.id) : '';
  if (linkedInvoice?.id && clientId && !linkedInvoice.client_id) {
    await patchRowsByIds(env, 'invoices', [linkedInvoice.id], {}, clientId).catch(() => []);
  }

  const baseRecord = {
    title: String(body.title ?? 'Ms.').slice(0, 12),
    client_name: String(body.clientName).trim(),
    folder_name: String(body.folderName).trim(),
    base_slug: baseSlug,
    password: '',
    ...passwordSecurity,
    short_code: shortCode,
    delivery_year: deliveryYear,
    delivery_month: deliveryMonth,
    generated_text_whatsapp: storedGeneratedTextWa,
    generated_text_instagram: storedGeneratedTextIg
  };
  // A client delivery may belong to one invoice session. Vendor
  // deliveries intentionally remain booking-scoped (session_id NULL).
  const isClientDelivery = String(body.type || 'client').trim().toLowerCase() !== 'vendor';
  const sessionId = isClientDelivery
    ? String(body.sessionId || body.session_id || '').trim().slice(0, 80)
    : '';
  if (sessionId) baseRecord.session_id = sessionId;
  // Optional event grouping fields. event_date stays a bare
  // YYYY-MM-DD (or empty for TBA); event_key is whatever the
  // frontend handed us (an existing row's event_key, the
  // anchor row's id used as a cross-ref, or a fresh UUID for
  // brand-new top-level events). Both are dropped at the
  // schema-fallback layer below if the columns don't exist on
  // a legacy schema.
  const eventDateRaw = String(body.eventDate || '').trim();
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(eventDateRaw) ? eventDateRaw : '';
  const eventKey = String(body.eventKey || '').trim().slice(0, 80);
  const eventFields = {};
  if (eventDate) eventFields.event_date = eventDate;
  if (eventKey) eventFields.event_key = eventKey;
  Object.assign(baseRecord, eventFields);
  const linkedRecord = clientId ? { ...baseRecord, client_id: clientId } : baseRecord;
  const stripEvent = (record) => {
    const next = { ...record };
    delete next.event_date;
    delete next.event_key;
    return next;
  };
  const stripSession = (record) => {
    const next = { ...record };
    delete next.session_id;
    return next;
  };
  const variantsFor = (record) => [
    { record, strippedEvent: false, strippedSession: false },
    { record: stripSession(record), strippedEvent: false, strippedSession: true },
    { record: stripEvent(record), strippedEvent: true, strippedSession: false },
    { record: stripEvent(stripSession(record)), strippedEvent: true, strippedSession: true }
  ];
  const recordVariants = [
    ...variantsFor(linkedRecord),
    ...variantsFor(baseRecord)
  ];

  // Track whether we had to drop event_date/event_key to land the
  // delivery row. The frontend uses this to surface a clear
  // "DB migration part 6 not applied" warning instead of silently
  // saving a row that won't group on /db.
  const requestedEventGrouping = !!(eventDate || eventKey);
  let eventColumnsMissing = false;
  let sessionColumnMissing = false;

  let deliveryRows;
  let lastDeliveryError = null;
  for (const variant of recordVariants) {
    try {
      deliveryRows = await supabaseFetch(env, '/rest/v1/deliveries', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(variant.record)
      });
      if (variant.strippedEvent && requestedEventGrouping) eventColumnsMissing = true;
      if (variant.strippedSession && sessionId) sessionColumnMissing = true;
      break;
    } catch (error) {
      lastDeliveryError = error;
      if (!isSchemaError(error)) break;
    }
  }
  if (!deliveryRows && lastDeliveryError) throw lastDeliveryError;

  const delivery = Array.isArray(deliveryRows) ? deliveryRows[0] : deliveryRows;
  if (!delivery?.id) return json({ error: 'Delivery was not created.' }, 500);

  // Per-delivery unique link slug. The shared folder-derived
  // `baseSlug` is intentionally NOT used here: the
  // `delivery_links_service_slug_uidx` unique index on
  // (service, slug) would otherwise reject a second delivery that
  // reuses the same folder/event (e.g. a vendor delivery saved
  // after the client delivery), surfacing as a PostgREST 23505 and
  // the opaque "Database request failed" toast on /l. Suffixing the
  // per-delivery `shortCode` (already unique via
  // deliveries_short_code_uidx) makes (service, slug) unique per
  // delivery. `delivery_links.slug` is never used as a lookup or
  // display key — all link reads are by delivery_id, and public
  // routing resolves via deliveries.base_slug / short_code — so the
  // stored value is free to change without affecting any route.
  const folderName = String(delivery.folder_name || body.folderName || '').trim();
  let driveFolders = null;
  if (isClientDelivery && folderName) {
    try {
      driveFolders = await ensureEventDriveFolders(env, request.url, folderName);
    } catch (driveErr) {
      console.warn('[deliveries-save] auto Drive folder sync skipped:', driveErr?.message || driveErr);
    }
  }

  const linkSlug = `${baseSlug}-${shortCode}`;
  const rows = cleanLinks.map((link) => ({
    delivery_id: delivery.id,
    service: link.service,
    original_url: link.originalUrl,
    slug: linkSlug,
    short_path: `/${shortCode}`,
    link_done: link.link_done
  }));
  const hasGdLink = rows.some((r) => {
    const s = String(r.service || '').toLowerCase();
    return s === 'gd' || s === 'drive' || s === 'google drive';
  });
  if (!hasGdLink && driveFolders?.editedFolder?.webViewLink) {
    rows.push({
      delivery_id: delivery.id,
      service: 'gd',
      original_url: driveFolders.editedFolder.webViewLink,
      slug: linkSlug,
      short_path: `/${shortCode}`,
      link_done: Boolean(body?.linkDone)
    });
  }

  if (rows.length) {
    try {
      await supabaseFetch(env, '/rest/v1/delivery_links', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(rows)
      });
    } catch (error) {
      // The per-delivery linkSlug above should prevent the
      // (service, slug) unique collision, but if a 23505 still
      // occurs, log an explicit diagnostic server-side (the
      // generic user-facing message is produced by the global API
      // catch). Rethrow so behaviour is otherwise unchanged.
      if (error?.code === '23505') {
        console.warn('[deliveries-save] delivery_links unique collision (23505) on (service, slug):', linkSlug, error?.message || '');
      }
      throw error;
    }
  }

  // Cross-ref fallback: when there is a linked invoice, stamp its
  // invoice_data jsonb blob with delivery_id + event_key so /db can
  // recover the grouping even when the delivery row could not store
  // the event_key column itself (e.g. pre-part-6 schema). This is a
  // best-effort patch — failures here never block the save response.
  if (linkedInvoice?.id) {
    try {
      const existingData = (linkedInvoice.invoice_data && typeof linkedInvoice.invoice_data === 'object') ? linkedInvoice.invoice_data : {};
      const patchedData = { ...existingData };
      let dirty = false;
      if (!patchedData.delivery_id) {
        patchedData.delivery_id = delivery.id;
        dirty = true;
      }
      if (!patchedData.event_key && eventKey) {
        patchedData.event_key = eventKey;
        dirty = true;
      }
      if (dirty) {
        await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(linkedInvoice.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ invoice_data: patchedData })
        });
      }
    } catch (error) {
      console.warn('[deliveries-save] cross-ref invoice_data patch failed:', error?.message || error);
    }
  }

  // Best-effort auto-link: if a /cull session was started for this event
  // before the gallery delivery link existed, stamp its delivery_id now.
  if (isClientDelivery && eventKey && delivery?.id) {
    try {
      const sessionFilter = sessionId
        ? `&booking_session_id=eq.${encodeURIComponent(sessionId)}`
        : '&booking_session_id=is.null';
      await supabaseFetch(
        env,
        `/rest/v1/cull_sessions?event_key=eq.${encodeURIComponent(eventKey)}&delivery_id=is.null${sessionFilter}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            delivery_id: delivery.id,
            updated_at: new Date().toISOString()
          })
        }
      );
    } catch (error) {
      if (!isSchemaError(error)) {
        console.warn('[deliveries-save] cull_sessions auto-link failed:', error?.message || error);
      }
    }
  }

  // Best-effort auto-enable Personal Vault once a client reaches 2+
  // client deliveries (only if the client has never had a vault yet,
  // so manually disabled vaults stay disabled).
  let autoEnabledVault = null;
  if (isClientDelivery && clientId) {
    try {
      autoEnabledVault = await maybeAutoEnableClientVault(env, clientId);
    } catch (vaultErr) {
      if (!isSchemaError(vaultErr)) {
        console.warn('[deliveries-save] auto Personal Vault enable skipped:', vaultErr?.message || vaultErr);
      }
    }
  }

  if (eventColumnsMissing) {
    console.warn('[deliveries-save] event_date/event_key columns missing — apply db-migration-part-6.sql');
  }
  if (sessionColumnMissing) {
    console.warn('[deliveries-save] session_id column missing — apply db-migration-part-15.sql');
  }

  return json({
    ok: true,
    deliveryId: delivery.id,
    deliveryUrl,
    shortCode,
    shortUrl: `/${shortCode}`,
    shortLink: `${PUBLIC_SITE}/${shortCode}`,
    password,
    generatedText,
    savedLinks: rows.length,
    ...(driveFolders ? { driveFolders } : {}),
    ...(autoEnabledVault ? { personalVault: autoEnabledVault } : {}),
    ...(eventColumnsMissing ? { migrationMissing: 'deliveries.event_key' } : {}),
    ...(sessionColumnMissing ? { sessionMigrationMissing: 'deliveries.session_id' } : {})
  });
}

async function handleAdminOpenDelivery(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const id = String(url.searchParams.get('id') || '').trim();
  if (!id) return json({ error: 'Missing delivery id.' }, 400);

  const delivery = await getDeliveryById(env, id);
  if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

  const shortCode = deliveryShortCode(delivery) || explicitShortCode(delivery);
  if (!shortCode) return json({ error: 'Delivery short link is unavailable.' }, 404);

  const gallerySession = await createGallerySession(env, delivery.id, deliveryPasswordVersion(delivery));
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/${encodeURIComponent(shortCode)}`,
      'Set-Cookie': gallerySession.cookie,
      'Cache-Control': 'no-store'
    }
  });
}

async function handleUnlock(request, env) {
  // Body is parsed up-front so we can branch on whether this is a real
  // password attempt (counts toward the gallery rate limit) or an
  // empty-password probe (does not — see below).
  const body = await request.json().catch(() => ({}));
  const lookup = String(body.slug || body.shortCode || '').trim();
  const password = String(body.password || '').trim();

  // Admin-session bypass.
  //
  // /db opens View Links straight to /<short>, which lands on the
  // gallery page. Authenticated admins should not need to remember
  // each delivery's gallery password; if the request carries a valid
  // signed admin session cookie (HttpOnly, set by /api/admin-check),
  // we skip gallery-password verification and the per-IP gallery
  // lockout entirely. The cookie is HttpOnly so it never reaches the
  // frontend — the server is the only thing that can read it.
  //
  // Public visitors are unaffected: with no admin cookie they go down
  // the existing password / rate-limit path.
  const adminSession = await verifyAdminSessionCookiePayload(request, env);
  const adminBypass = adminSession.valid;

  // Rate-limit password attempts (12/min) and empty-password probes
  // separately (30/min) so mount-time page loads never burn a public
  // visitor's password budget while automated enumeration is blocked.
  if (!adminBypass) {
    const limited = password
      ? enforceRateLimit(request, 'gallery-unlock', { limit: 12, windowMs: 60 * 1000, blockMs: 15 * 60 * 1000 })
      : enforceRateLimit(request, 'gallery-unlock-probe', { limit: 30, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 });
    if (limited) return limited;
    if (password && lookup) {
      const targetLimited = enforceRateLimit(
        request,
        `gallery-unlock-target:${lookup.toLowerCase()}`,
        { limit: 25, windowMs: 60 * 1000, blockMs: 15 * 60 * 1000 },
      );
      if (targetLimited) return targetLimited;
    }
  }

  const delivery = await getDeliveryByLookup(env, lookup);
  if (!delivery || (!adminBypass && !cleanShortCode(lookup) && shouldBlockFolderSlug(delivery))) {
    return json({ error: 'Delivery not found.' }, 404);
  }

  const gallerySession = await readGallerySessionCookie(request, env, delivery);
  if (adminBypass) {
    // Distinct event so admin previews don't pollute the
    // password_success / opens stats with operator-side traffic.
    await insertLog(env, request, delivery.id, 'admin_unlock');
  } else {
    if (gallerySession.valid && !password) {
      const payload = await publicDeliveryPayload(env, delivery);
      return json({
        ok: true,
        sessionExpiresAt: gallerySession.expiresAt,
        unlockedViaVault: Boolean(gallerySession.viaVault),
        ...(gallerySession.vaultCode ? { vaultPath: `/v/${gallerySession.vaultCode}` } : {}),
        ...payload
      });
    }

    // Empty-password probe by a non-admin visitor.
    //
    // The public gate calls /api/unlock once on mount with an empty
    // password so it can render "Hello, <Title> <Client Name>"
    // before the visitor types the access key. We answer with
    // ONLY the safe public-facing metadata (title + client name —
    // the same values that already appear in the WhatsApp/IG
    // delivery message we sent the client). No links, no folder
    // name, no delivery id, no logs are written. If the metadata
    // cannot be loaded the gate falls back gracefully to "Hello".
    if (!password) {
      return json({
        ok: false,
        gate: {
          title: String(delivery.title || ''),
          clientName: String(delivery.client_name || '')
        }
      });
    }
    if (!(await verifyGalleryPassword(delivery, password))) {
      // Only count an attempt as failed when a password was actually
      // submitted. Empty-password probes return the gate metadata
      // shape above and don't add a password_failed row.
      await insertLog(env, request, delivery.id, 'password_failed');
      return json({ error: 'Wrong password.' }, 401);
    }
    await insertLog(env, request, delivery.id, 'password_success');
  }

  const payload = await publicDeliveryPayload(env, delivery);
  if (adminBypass) {
    // /api/admin-open-delivery also mints a two-hour, delivery-bound
    // gallery cookie. Prefer that fixed expiry when present; otherwise
    // the admin session itself remains the authority (15 minutes).
    const sessionExpiresAt = gallerySession.valid ? gallerySession.expiresAt : adminSession.expiresAt;
    return json({ ok: true, sessionExpiresAt, ...payload });
  }
  const newGallerySession = await createGallerySession(env, delivery.id, deliveryPasswordVersion(delivery));
  return json(
    { ok: true, sessionExpiresAt: newGallerySession.expiresAt, ...payload },
    200,
    { 'Set-Cookie': newGallerySession.cookie, 'Cache-Control': 'no-store' }
  );
}

function hasAnyOwnerSessionCookie(request) {
  return Boolean(
    getCookie(request, ADMIN_SESSION_COOKIE)
    || getCookie(request, GALLERY_SESSION_COOKIE)
    || getCookie(request, VAULT_SESSION_COOKIE)
  );
}

async function resolveAuthorizedPublicDelivery(request, env, lookup, options = {}) {
  const {
    rateLimitScope = '',
    limit = 60,
    windowMs = 60 * 1000,
    blockMs = 5 * 60 * 1000,
    jsonError = true,
    unauthMessage = 'Unlock the delivery first.',
  } = options;

  if (rateLimitScope) {
    const limited = enforceRateLimit(request, rateLimitScope, { limit, windowMs, blockMs }, false);
    if (limited) return { error: limited };
  }

  const fail = (status, msg) => (
    jsonError ? json({ error: msg }, status) : new Response(msg, { status })
  );

  // Fast-fail 401 before any DB lookup when caller presents no session cookie (closes 404-vs-401 oracle)
  if (!hasAnyOwnerSessionCookie(request)) {
    return { error: fail(401, unauthMessage) };
  }

  const isAdmin = await verifyAdminSessionCookie(request, env);
  const delivery = await getDeliveryByLookup(env, lookup);
  if (!delivery?.id) {
    return { error: fail(isAdmin ? 404 : 401, isAdmin ? 'Delivery not found.' : unauthMessage) };
  }
  if (!isAdmin && !cleanShortCode(lookup) && shouldBlockFolderSlug(delivery)) {
    return { error: fail(401, unauthMessage) };
  }

  const authorized = isAdmin || await verifyGallerySessionCookie(request, env, delivery);
  if (!authorized) {
    return { error: fail(401, unauthMessage) };
  }
  return { delivery, isAdmin };
}

async function handlePublicPasswordChange(request, env) {
  const body = await request.json().catch(() => ({}));
  const slug = String(body.slug || body.shortCode || '').trim();
  const currentPassword = String(body.currentPassword || '').trim();
  const newPassword = String(body.newPassword || '').trim();
  if (!slug) return json({ error: 'Missing delivery slug.' }, 400);

  // Strict per-IP + per-slug rate limit (5 attempts / 5 min, 15 min block)
  const limited = enforceRateLimit(
    request,
    `public-password-change:${slug.toLowerCase()}`,
    { limit: 5, windowMs: 5 * 60 * 1000, blockMs: 15 * 60 * 1000 }
  );
  if (limited) return limited;

  if (!currentPassword) return json({ error: 'Enter your current access key.' }, 400);
  if (newPassword.length < 6) return json({ error: 'New access key must be at least 6 characters.' }, 400);
  if (newPassword.length > 72) return json({ error: 'Use 72 characters or fewer.' }, 400);
  if (newPassword === currentPassword) {
    return json({ error: 'New access key must be different from your current access key.' }, 400);
  }

  try {
    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug);
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;

    // Constant-time PBKDF2 verification of currentPassword
    if (!(await verifyGalleryPassword(delivery, currentPassword))) {
      await insertLog(env, request, delivery.id, 'password_change_failed');
      return json({ error: 'Current access key is incorrect.' }, 401);
    }

    const hashed = await hashGalleryPassword(newPassword);
    const nextVersion = deliveryPasswordVersion(delivery) + 1;
    const redactPassLine = (text = '') =>
      String(text || '').replace(/((?:Password|𝗣𝗮𝘀𝘀𝘄𝗼𝗿𝗱)\s*:\s*)([^\r\n]+)/gi, '$1[protected]');
    const cleanWhatsapp = redactPassLine(stripPasswordHistoryMarker(delivery.generated_text_whatsapp || ''));
    const cleanInstagram = await withPasswordHistoryMarker(
      redactPassLine(delivery.generated_text_instagram || delivery.generated_text_whatsapp || ''),
      deliveryPasswordHistory(delivery),
      '',
      null
    );

    const patch = {
      ...hashed,
      password: '',
      password_version: nextVersion,
      password_set_by_client: true,
      generated_text_whatsapp: cleanWhatsapp,
      generated_text_instagram: cleanInstagram
    };

    await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(patch)
    });

    await insertLog(env, request, delivery.id, 'client_password_changed');

    // Re-issue fresh v3 ss_gallery_session for this browser; all prior sessions
    // on other devices carry the older password_version and are immediately invalidated.
    const refreshed = await createGallerySession(env, delivery.id, nextVersion);
    return json(
      {
        ok: true,
        passwordSetByClient: true,
        passwordVersion: nextVersion,
        sessionExpiresAt: refreshed.expiresAt
      },
      200,
      { 'Set-Cookie': refreshed.cookie, 'Cache-Control': 'no-store' }
    );
  } catch (error) {
    return json({ error: publicServerError('public-password-change', error, 'Could not update access key.') }, 500);
  }
}

async function handleGallerySessionCheck(request, env) {
  const url = new URL(request.url);
  const lookup = String(url.searchParams.get('slug') || url.searchParams.get('shortCode') || '').trim();
  if (!lookup) return json({ ok: false }, 400, { 'Cache-Control': 'no-store' });

  const adminSession = await verifyAdminSessionCookiePayload(request, env);
  if (!adminSession.valid) {
    const limited = enforceRateLimit(request, 'gallery-session-check', { limit: 60, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
    if (limited) return limited;
    if (!getCookie(request, GALLERY_SESSION_COOKIE) && !getCookie(request, VAULT_SESSION_COOKIE)) {
      return json({ ok: false, error: 'Gallery session is no longer active.' }, 401, { 'Cache-Control': 'no-store' });
    }
  }

  const delivery = await getDeliveryByLookup(env, lookup);
  if (!delivery?.id || (!adminSession.valid && !cleanShortCode(lookup) && shouldBlockFolderSlug(delivery))) {
    if (!adminSession.valid) {
      return json({ ok: false, error: 'Gallery session is no longer active.' }, 401, { 'Cache-Control': 'no-store' });
    }
    return json({ ok: false }, 404, { 'Cache-Control': 'no-store' });
  }

  // The gallery cookie is delivery-bound + password_version-bound. An admin
  // session may also access the page, but this endpoint never returns delivery data.
  const gallerySession = await readGallerySessionCookie(request, env, delivery);
  const session = gallerySession.valid ? gallerySession : adminSession;
  if (!session.valid || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now()) {
    return json({ ok: false, error: 'Gallery session is no longer active.' }, 401, { 'Cache-Control': 'no-store' });
  }

  return json({ ok: true, sessionExpiresAt: session.expiresAt }, 200, { 'Cache-Control': 'no-store' });
}

const ALLOWED_PUBLIC_CLICK_EVENTS = new Set([
  'button_click',
  'service_click',
  'invoice_view',
  'invoice_fullscreen',
  'invoice_download',
  'payment_bank_copy',
  'payment_bank',
  'payment_qr_download',
  'payment_qr'
]);

async function handleClick(request, env) {
  const limited = enforceRateLimit(request, 'gallery-click', { limit: 60, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const deliveryId = String(body.deliveryId || '').trim();
  const service = cleanLogService(body.service);
  const rawEventType = cleanLogEvent(body.eventType || body.event_type || 'button_click');
  if (!deliveryId || !service) return json({ ok: false }, 400);

  const isAdmin = await verifyAdminSessionCookie(request, env);
  const isGalleryUnlocked = isAdmin || await verifyGallerySessionCookie(request, env, deliveryId);
  if (!isGalleryUnlocked) return json({ ok: false, error: 'Unauthorized.' }, 401);

  // Never allow external callers to spoof admin_* or password_* events,
  // and skip logging admin preview clicks as client activity.
  if (isAdmin) return json({ ok: true });
  const safeEventType = ALLOWED_PUBLIC_CLICK_EVENTS.has(rawEventType) ? rawEventType : 'button_click';
  await insertLog(env, request, deliveryId, safeEventType, service);
  return json({ ok: true });
}

async function handleOpenLink(request, env) {
  const limited = enforceRateLimit(request, 'open-link', { limit: 60, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 }, false);
  if (limited) return limited;
  const url = new URL(request.url);
  const deliveryId = String(url.searchParams.get('deliveryId') || url.searchParams.get('delivery_id') || '').trim();
  const service = cleanService(url.searchParams.get('service'));
  if (!deliveryId || !service) return new Response('Missing link.', { status: 400 });

  const isAdmin = await verifyAdminSessionCookie(request, env);
  const isGalleryUnlocked = isAdmin || await verifyGallerySessionCookie(request, env, deliveryId);
  const isGuestUnlocked = !isGalleryUnlocked && await verifyGuestSessionForDeliveryId(request, env, deliveryId);
  if (!isGalleryUnlocked && !isGuestUnlocked) {
    return new Response('Unauthorized. Please unlock the delivery page first.', {
      status: 401,
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const rows = await supabaseFetch(
    env,
    `/rest/v1/delivery_links?select=*&delivery_id=eq.${encodeURIComponent(deliveryId)}&service=eq.${encodeURIComponent(service)}&limit=1`
  ).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : rows;
  const target = String(row?.original_url || '').trim();
  if (!target) return new Response('Link unavailable.', { status: 404 });

  if (!isAdmin) {
    await insertLog(env, request, deliveryId, isGuestUnlocked ? 'guest_click' : 'service_click', service);
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      'Cache-Control': 'no-store'
    }
  });
}

async function handleDbSearch(request, env, ctx) {
  const url = new URL(request.url);
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  if (ctx?.waitUntil) {
    ctx.waitUntil(maybeSweepExpiredCullPreviews(env).catch(() => 0));
  }

  const q = (url.searchParams.get('q') || '').trim().toLowerCase();

  // Parallelize the four independent top-level reads. Each call hits
  // a different Supabase table and none depend on each other, so the
  // total wall time drops from sum-of-latencies to max-of-latencies.
  const tolerantSupabase = async (path) => {
    try {
      const rows = await supabaseFetch(env, path);
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      if (isSchemaError(error)) return [];
      throw error;
    }
  };

  const [allDeliveries, allInvoices, clientRows, allPaymentProofs, printStatsByDelivery] = await Promise.all([
    supabaseFetch(env, '/rest/v1/deliveries?select=*&order=created_at.desc&limit=200')
      .then((rows) => Array.isArray(rows) ? rows : []),
    tolerantSupabase('/rest/v1/invoices?select=*&order=updated_at.desc&limit=200'),
    fetchClients(env),
    tolerantSupabase('/rest/v1/payment_proofs?select=*&order=uploaded_at.asc&limit=1000'),
    (async () => {
      const counts = new Map();
      const pageSize = 1000;
      for (let offset = 0; offset < 10000; offset += pageSize) {
        const rows = await supabaseFetch(
          env,
          `/rest/v1/print_photos?select=delivery_id,selected&limit=${pageSize}&offset=${offset}`
        );
        if (!Array.isArray(rows) || !rows.length) break;
        for (const r of rows) {
          const did = String(r?.delivery_id || '').trim();
          if (!did) continue;
          let st = counts.get(did);
          if (!st) { st = { total: 0, selected: 0 }; counts.set(did, st); }
          st.total += 1;
          if (r.selected === true) st.selected += 1;
        }
        if (rows.length < pageSize) break;
      }
      return counts;
    })().catch(() => new Map()),
  ]);

  // Delivery-scoped reads (links + access logs) depend on the
  // delivery id list, so they wait on the deliveries query — but
  // the two queries themselves run in parallel.
  const ids = allDeliveries.map((d) => d.id);
  let links = [];
  let logs = [];
  if (ids.length) {
    const inList = ids.join(',');
    [links, logs] = await Promise.all([
      supabaseFetch(env, `/rest/v1/delivery_links?select=*&delivery_id=in.(${inList})&order=created_at.asc`)
        .then((rows) => Array.isArray(rows) ? rows : []),
      supabaseFetch(env, `/rest/v1/delivery_access_logs?select=*&delivery_id=in.(${inList})&order=created_at.desc&limit=1000`)
        .then((rows) => Array.isArray(rows) ? rows : []),
    ]);
  }

  // External IP/ISP enrichment dropped from the dashboard load payload entirely;
  // logs still carry ip_address / country / city verbatim.

  // Group links and logs by delivery_id once so the items.map below is O(N)
  const linksByDelivery = new Map();
  for (const link of links) {
    const id = String(link?.delivery_id || '');
    if (!id) continue;
    let bucket = linksByDelivery.get(id);
    if (!bucket) { bucket = []; linksByDelivery.set(id, bucket); }
    bucket.push(link);
  }
  const logsByDelivery = new Map();
  for (const log of logs) {
    const id = String(log?.delivery_id || '');
    if (!id) continue;
    let bucket = logsByDelivery.get(id);
    if (!bucket) { bucket = []; logsByDelivery.set(id, bucket); }
    bucket.push(log);
  }

  const paymentProofsByInvoice = new Map();
  for (const proof of allPaymentProofs) {
    const invoiceId = String(proof?.invoice_id || '').trim();
    if (!invoiceId) continue;
    let bucket = paymentProofsByInvoice.get(invoiceId);
    if (!bucket) { bucket = []; paymentProofsByInvoice.set(invoiceId, bucket); }
    bucket.push({
      ...proof,
      image_url: `/api/payment-proof-image?id=${encodeURIComponent(proof.id)}`
    });
  }

  // Clients is derived from client records, invoices, and deliveries.
  const clients = buildClientSummaries(clientRows, allInvoices, allDeliveries, q);
  const rawClientById = new Map((Array.isArray(clientRows) ? clientRows : []).map((c) => [String(c?.id || ''), c]));
  await Promise.all(
    clients.map(async (c) => {
      const raw = c.client_id ? rawClientById.get(c.client_id) : null;
      if (!raw?.vault_passcode_hash) return;
      const dec = await decryptGalleryPasswordToken(env, raw.vault_passcode_hash);
      if (dec) c.vault_passcode = dec;
    }),
  );
  const matchedClientIds = new Set(clients.map((c) => String(c.client_id || '').trim()).filter(Boolean));
  const matchedInvoiceIds = new Set(clients.flatMap((c) => (Array.isArray(c.invoice_ids) ? c.invoice_ids : [])));

  const invoiceRows = q
    ? allInvoices.filter((inv) => {
      if (matchedInvoiceIds.has(String(inv?.id || ''))) return true;
      if (inv?.client_id && matchedClientIds.has(String(inv.client_id))) return true;
      const invData = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
      const haystack = buildDbSearchHaystack(
        [
          inv.client_name,
          inv.status,
          inv.invoice_date,
          inv.event_date,
          inv.venue,
          inv.created_at,
          inv.updated_at,
          invData.folderName || invData.folder_name,
          invData.eventName || invData.event_name || invData.title,
          dateSearchTokens(inv.event_date),
          dateSearchTokens(inv.invoice_date),
        ],
        [inv.client_contact],
      );
      return matchesDbSearch(haystack, q);
    })
    : allInvoices;

  const latestInvoiceByClient = latestByClientKey(allInvoices);
  const latestDeliveryByClient = latestByClientKey(allDeliveries);
  const invoiceById = new Map();
  const invoiceByDeliveryId = new Map();
  for (const inv of allInvoices) {
    const invId = String(inv?.id || '').trim();
    if (invId) invoiceById.set(invId, inv);
    const data = (inv?.invoice_data && typeof inv.invoice_data === 'object') ? inv.invoice_data : {};
    const deliveryId = String(data.delivery_id || '').trim();
    if (deliveryId && !invoiceByDeliveryId.has(deliveryId)) {
      invoiceByDeliveryId.set(deliveryId, inv);
    }
  }

  const clientById = new Map();
  for (const client of (Array.isArray(clientRows) ? clientRows : [])) {
    const cid = String(client?.id || '').trim();
    if (cid) clientById.set(cid, client);
  }
  const deliveryCountByClientId = new Map();
  for (const del of allDeliveries) {
    const cid = String(del?.client_id || '').trim();
    if (!cid) continue;
    const delKey = String(del.id || '').trim();
    const typedEventKey = String(del.event_key || '').trim();
    const linkedInv = invoiceByDeliveryId.get(delKey) || invoiceById.get(typedEventKey) || null;
    if (isVendorScopedDelivery(del, clientById.get(cid) || null, linkedInv)) continue;
    deliveryCountByClientId.set(cid, (deliveryCountByClientId.get(cid) || 0) + 1);
  }

  const items = await Promise.all(allDeliveries.map(async (d) => {
    const key = String(d.id);
    const dl = linksByDelivery.get(key) || [];
    const lg = logsByDelivery.get(key) || [];
    const adminLogs = lg.filter((log) => String(log?.event_type || '').startsWith('admin_'));
    const isPairedAdminPageView = (log) => {
      if (String(log?.event_type || '') !== 'page_view') return false;
      const logTime = new Date(log?.created_at || '').getTime();
      if (Number.isNaN(logTime)) return false;
      const ip = String(log?.ip_address || '');
      return adminLogs.some((adminLog) => {
        if (ip && String(adminLog?.ip_address || '') !== ip) return false;
        const adminTime = new Date(adminLog?.created_at || '').getTime();
        return !Number.isNaN(adminTime) && Math.abs(adminTime - logTime) <= 60 * 1000;
      });
    };
    const publicLogs = lg.filter((log) => {
      const type = String(log?.event_type || '');
      return !type.startsWith('admin_') && !isPairedAdminPageView(log);
    });
    let clicks = 0;
    let opens = 0;
    for (const log of publicLogs) {
      const type = log?.event_type;
      if (type === 'page_view' || type === 'password_success') opens += 1;
      else if (type !== 'admin_unlock' && type !== 'password_failed') clicks += 1;
    }
    const shortCode = deliveryShortCode(d);
    const shortPath = shortCode ? `/${shortCode}` : '';
    const displayPassword = await deliveryPasswordForDisplay(d, env);
    const deliveryDoneBool = !!d.delivery_done;
    // Rebuild generated messages from canonical delivery fields so
    // older rows pick up template changes without a manual repair.
    const messageInput = displayPassword && shortCode
      ? deliveryMessageInput({
          title: d.title ?? 'Ms.',
          clientName: d.client_name,
          folderName: d.folder_name,
          eventDate: d.event_date,
          shortCode,
          password: displayPassword,
          deliveryDone: deliveryDoneBool
        })
      : null;
    const generatedText = messageInput
      ? buildDeliveryMessage(messageInput)
      : stripPasswordHistoryMarker(d.generated_text_whatsapp);
    const generatedTextIg = messageInput
      ? generatedText
      : stripPasswordHistoryMarker(d.generated_text_instagram);
    const passwordHistory = deliveryPasswordHistory(d);
    // Effective event grouping key.
    //
    // Preferred source is the typed column (deliveries.event_key,
    // populated when db-migration-part-6.sql is applied). If the
    // column is missing/empty we recover the link via the cross-ref
    // we stamped into the linked invoice's invoice_data jsonb on
    // save (handleSave below): any invoice whose invoice_data
    // .delivery_id matches this delivery contributes its own id as
    // the effective event_key, so /db's grouping pass on the client
    // can still merge the invoice + delivery into a single row.
    const typedEventKey = String(d.event_key || '').trim();
    const linkedInvoiceForDelivery = invoiceByDeliveryId.get(key) || invoiceById.get(typedEventKey) || null;
    const linkedInvoiceData = (linkedInvoiceForDelivery?.invoice_data && typeof linkedInvoiceForDelivery.invoice_data === 'object')
      ? linkedInvoiceForDelivery.invoice_data
      : {};
    const linkedInvoiceType = String(
      linkedInvoiceForDelivery?.invoice_type
        || linkedInvoiceData.invoiceType
        || d.type
        || ''
    ).trim().toLowerCase() === 'vendor' ? 'vendor' : 'client';
    let effectiveEventKey = typedEventKey;
    if (!effectiveEventKey) {
      if (linkedInvoiceForDelivery?.id) effectiveEventKey = String(linkedInvoiceForDelivery.id);
    }
    return {
      id: d.id,
      type: linkedInvoiceType,
      title: d.title,
      client_id: d.client_id || '',
      client_name: d.client_name,
      folder_name: d.folder_name,
      base_slug: d.base_slug,
      password: displayPassword,
      delivery_year: d.delivery_year,
      delivery_month: d.delivery_month,
      generated_text_whatsapp: generatedText,
      generated_text_instagram: generatedTextIg,
      created_at: d.created_at,
      event_date: d.event_date || '',
      // Completion flag (db-migration-part-8). Coerced to a real
      // boolean so a missing column on a legacy schema reads as
      // false rather than leaking null into the dashboard.
      delivery_done: deliveryDoneBool,
      print_submitted_at: d.print_submitted_at || null,
      print_limit: Number(d.print_limit || 0) || null,
      print_total: (printStatsByDelivery.get(key) || { total: 0 }).total,
      print_selected: (printStatsByDelivery.get(key) || { selected: 0 }).selected,
      password_history: passwordHistory,
      event_key: effectiveEventKey,
      session_id: String(d.session_id || '').trim() || null,
      delivery_url: shortPath,
      short_code: shortCode,
      short_url: shortPath,
      guest_code: cleanGuestCode(d.guest_code) || '',
      guest_enabled: Boolean(d.guest_enabled),
      password_set_by_client: Boolean(d.password_set_by_client),
      password_version: deliveryPasswordVersion(d),
      client_vault: (() => {
        const cid = String(d.client_id || '').trim();
        const client = cid ? clientById.get(cid) : null;
        if (!client) return null;
        return {
          client_id: cid,
          vault_enabled: Boolean(client.vault_enabled),
          vault_code: cleanVaultCode(client.vault_code) || '',
          has_passcode: Boolean(String(client.vault_passcode_hash || '').trim()),
          vault_version: clientVaultVersion(client),
          delivery_count: deliveryCountByClientId.get(cid) || 1
        };
      })(),
      needs_secure_repair: !shortCode,
      gallery_code: galleryCodeFromSlug(d.base_slug),
      related_invoice: invoiceSummary(relatedByClientKey(d, latestInvoiceByClient)),
      links: dl,
      stats: { opens, clicks, logs: publicLogs.slice(0, 50) }
    };
  }));

  const invoicesWithRelated = invoiceRows.map((inv) => {
    // Effective event grouping key for invoices. Same priority as
    // deliveries above: the typed column wins, falling back to the
    // jsonb mirror that normalizeInvoicePayload writes on every
    // save. This keeps /db grouping correct even when the
    // invoices.event_key column has been stripped at save time
    // (pre-part-6 schemas).
    const data = (inv?.invoice_data && typeof inv.invoice_data === 'object') ? inv.invoice_data : {};
    const effectiveEventKey = String(inv.event_key || data.event_key || '').trim();
    return {
      ...inv,
      event_key: effectiveEventKey,
      invoice_type: String(inv.invoice_type || data.invoiceType || '').trim().toLowerCase() === 'vendor' ? 'vendor' : 'client',
      payment_proofs: paymentProofsByInvoice.get(String(inv.id || '')) || [],
      related_delivery: deliverySummary(relatedByClientKey(inv, latestDeliveryByClient))
    };
  });

  // Best-effort /cull session summaries so /db event rows can show live Cull status pills.
  const cullSessions = await loadDbCullSessionSummaries(env).catch(() => []);

  return json({ ok: true, items, invoices: invoicesWithRelated, clients, cullSessions });
}


async function handleClientSave(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);

  const currentId = String(body.id || body.client_id || '').trim();
  const fields = cleanClientPayload(body);
  if (!fields.name || !fields.normalized_name) return json({ error: 'Client name is required.' }, 400);

  // Duplicate detection: a duplicate has the same normalized_name
  // AND the same human-readable contact as the payload. Instead of
  // blocking the save with 409 (which is what the previous version
  // did and what the Amanda/Amanda W bug report tripped on), we
  // resolve the conflict by merging:
  //
  //   • currentId is empty / 'legacy:*'  → adopt the duplicate as
  //     the target. PATCH the duplicate row with the new fields and
  //     attach the operator's invoice/delivery ids to it. This is
  //     the case where a legacy:<name> bucket on /db is being
  //     promoted to a real client row that already exists.
  //
  //   • currentId is a real client row  → merge the duplicate INTO
  //     currentId. Reassign the duplicate's invoice/delivery
  //     rows to currentId, drop the duplicate client row, then
  //     PATCH currentId with the new fields. The surviving client
  //     row is currentId so the operator's stable selection
  //     identity in the UI doesn't move under their feet.
  //
  // Same-id matches (the duplicate IS the current row) are filtered
  // out by findDuplicateClient itself.
  const duplicate = await findDuplicateClient(env, fields, currentId);
  let targetClientId = '';
  let mergeSourceId = '';
  if (duplicate) {
    if (!currentId || currentId.startsWith('legacy:')) {
      targetClientId = String(duplicate.id);
    } else {
      targetClientId = currentId;
      mergeSourceId = String(duplicate.id);
    }
  } else if (currentId && !currentId.startsWith('legacy:')) {
    targetClientId = currentId;
  }

  const clientBody = {
    title: fields.title,
    name: fields.name,
    contact: fields.contact,
    normalized_name: fields.normalized_name,
    updated_at: new Date().toISOString()
  };

  let clientRows;
  if (targetClientId) {
    clientRows = await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(targetClientId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(clientBody)
    });
  } else {
    clientRows = await supabaseFetch(env, '/rest/v1/clients', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(clientBody)
    });
  }

  const client = Array.isArray(clientRows) ? clientRows[0] : clientRows;
  if (!client?.id) return json({ error: 'Client was not saved.' }, 500);
  const clientId = String(client.id);

  const invoicePayload = {
    client_title: fields.title,
    client_name: fields.name,
    client_contact: fields.contact
  };
  const deliveryPayload = {
    title: fields.title,
    client_name: fields.name
  };

  // Helper to fetch rows by client_id or explicit id list so we can
  // separate client-scoped rows from vendor-scoped rows before patching.
  // Vendor invoices (invoice_type === 'vendor') and vendor deliveries
  // (type === 'vendor' or empty honorific title) share the parent
  // client_id for event grouping, so we must ONLY update their client_id
  // pointer and NEVER overwrite their vendor client_name or title.
  const fetchCandidateRows = async (table, ownerIds = [], extraIds = []) => {
    const byId = new Map();
    for (const ownerId of ownerIds.filter(Boolean)) {
      try {
        const rows = await supabaseFetch(env, `/rest/v1/${table}?select=*&client_id=eq.${encodeURIComponent(ownerId)}`);
        for (const r of (Array.isArray(rows) ? rows : [])) {
          if (r?.id) byId.set(String(r.id), r);
        }
      } catch (error) {
        if (!isSchemaError(error)) throw error;
      }
    }
    const cleanExtra = uniqueIds(extraIds);
    if (cleanExtra.length) {
      try {
        const rows = await supabaseFetch(env, `/rest/v1/${table}?select=*&id=in.(${inFilter(cleanExtra)})`);
        for (const r of (Array.isArray(rows) ? rows : [])) {
          if (r?.id) byId.set(String(r.id), r);
        }
      } catch (error) {
        if (!isSchemaError(error)) throw error;
      }
    }
    return [...byId.values()];
  };

  const ownerClientIds = [clientId, ...(mergeSourceId && mergeSourceId !== clientId ? [mergeSourceId] : [])];
  const [candidateInvoices, candidateDeliveries] = await Promise.all([
    fetchCandidateRows('invoices', ownerClientIds, body.invoiceIds),
    fetchCandidateRows('deliveries', ownerClientIds, body.deliveryIds),
  ]);

  const vendorDeliveryIdsFromInvoices = new Set();
  const vendorEventKeys = new Set();
  const clientScopedInvoiceIds = [];
  const vendorScopedInvoiceIds = [];

  for (const inv of candidateInvoices) {
    const invId = String(inv?.id || '');
    if (!invId) continue;
    if (invoiceRecordType(inv) === 'vendor') {
      vendorScopedInvoiceIds.push(invId);
      const data = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
      if (data.delivery_id) vendorDeliveryIdsFromInvoices.add(String(data.delivery_id));
      const ek = String(inv.event_key || data.event_key || '').trim();
      if (ek) vendorEventKeys.add(ek);
    } else {
      clientScopedInvoiceIds.push(invId);
    }
  }

  const clientScopedDeliveryIds = [];
  const vendorScopedDeliveryIds = [];
  for (const del of candidateDeliveries) {
    const delId = String(del?.id || '');
    if (!delId) continue;
    const isVendorDel =
      String(del?.type || '').trim().toLowerCase() === 'vendor'
      || String(del?.title ?? 'Ms.').trim() === ''
      || vendorDeliveryIdsFromInvoices.has(delId)
      || (del?.event_key && vendorEventKeys.has(String(del.event_key).trim()) && normalizeClientName(del.client_name) !== fields.normalized_name);
    if (isVendorDel) {
      vendorScopedDeliveryIds.push(delId);
    } else {
      clientScopedDeliveryIds.push(delId);
    }
  }

  const [patchedClientInvoices, patchedVendorInvoices, patchedClientDeliveries, patchedVendorDeliveries] = await Promise.all([
    clientScopedInvoiceIds.length ? patchRowsByIds(env, 'invoices', clientScopedInvoiceIds, invoicePayload, clientId) : [],
    vendorScopedInvoiceIds.length ? patchRowsByIds(env, 'invoices', vendorScopedInvoiceIds, {}, clientId) : [],
    clientScopedDeliveryIds.length ? patchRowsByIds(env, 'deliveries', clientScopedDeliveryIds, deliveryPayload, clientId) : [],
    vendorScopedDeliveryIds.length ? patchRowsByIds(env, 'deliveries', vendorScopedDeliveryIds, {}, clientId) : [],
  ]);

  if (mergeSourceId && mergeSourceId !== clientId) {
    await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(mergeSourceId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    }).catch((error) => {
      if (!isSchemaError(error)) console.warn('[clients] merge reap failed:', error?.message || error);
    });
  }

  const invoiceIds = new Set([...patchedClientInvoices, ...patchedVendorInvoices].map((row) => String(row.id || '')).filter(Boolean));
  const deliveryIds = new Set([...patchedClientDeliveries, ...patchedVendorDeliveries].map((row) => String(row.id || '')).filter(Boolean));

  return json({
    ok: true,
    client,
    merged: !!mergeSourceId,
    updated: {
      invoices: invoiceIds.size,
      deliveries: deliveryIds.size
    }
  });
}

async function handleDbDelete(request, env) {
  const body = await request.json();
  const password = String(body.password || '').trim();
  const rawIds = Array.isArray(body.ids)
    ? body.ids
    : String(body.id || '').split(',');
  const ids = [...new Set(rawIds.map((v) => String(v || '').trim()).filter(Boolean))];
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!ids.length) return json({ error: 'Missing record id.' }, 400);

  for (const id of ids) {
    await deleteDeliveryR2Prefix(env, id).catch(() => {});
    await deleteDeliveryHighlightsR2Prefix(env, id).catch(() => {});
  }
  const inList = ids.map((id) => encodeURIComponent(id)).join(',');
  await supabaseFetch(env, `/rest/v1/delivery_access_logs?delivery_id=in.(${inList})`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  }).catch(() => {});
  await supabaseFetch(env, `/rest/v1/delivery_links?delivery_id=in.(${inList})`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  }).catch(() => {});
  await supabaseFetch(env, `/rest/v1/deliveries?id=in.(${inList})`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  });

  return json({ ok: true, deleted: ids.length });
}

async function handleDbClearLogs(request, env) {
  const body = await request.json();
  const password = String(body.password || '').trim();
  const id = String(body.id || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!id) return json({ error: 'Missing record id.' }, 400);

  // Per-card delete: when the caller passes explicit log ids we delete
  // ONLY those rows, and ALWAYS scope the delete to this delivery_id so
  // a stray/forged id can never reach another delivery's logs. With no
  // ids we fall back to clearing this delivery's whole timeline.
  const logIds = Array.isArray(body.logIds)
    ? [...new Set(body.logIds.map((value) => String(value || '').trim()).filter(Boolean))]
    : [];
  const deliveryFilter = `delivery_id=eq.${encodeURIComponent(id)}`;

  if (Array.isArray(body.logIds) && !logIds.length) {
    return json({ error: 'No valid log ids supplied.' }, 400);
  }

  const path = logIds.length
    ? `/rest/v1/delivery_access_logs?${deliveryFilter}&id=in.(${logIds.map((value) => encodeURIComponent(value)).join(',')})`
    : `/rest/v1/delivery_access_logs?${deliveryFilter}`;

  await supabaseFetch(env, path, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  });

  return json({ ok: true });
}

async function handleDbRepairDelivery(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  const id = String(body.id || body.deliveryId || '').trim();
  const rotatePassword = Boolean(body.rotatePassword);
  // Custom password path. When the operator sets a specific password
  // via the pencil control, body.customPassword carries it. Validate
  // with the same minimal bounds the gallery unlock expects: trim
  // whitespace, reject empty, cap length so the hash input stays sane.
  const customPasswordRequested = body.customPassword !== undefined && body.customPassword !== null;
  const customPassword = customPasswordRequested ? String(body.customPassword).trim() : '';
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!id) return json({ error: 'Missing delivery id.' }, 400);
  if (customPasswordRequested) {
    if (!customPassword) return json({ error: 'Password cannot be empty.' }, 400);
    if (customPassword.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);
    if (customPassword.length > 72) return json({ error: 'Use 72 characters or fewer.' }, 400);
  }

  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=*&id=eq.${encodeURIComponent(id)}&limit=1`
  );
  const delivery = Array.isArray(rows) ? rows[0] : rows;
  if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

  const existingCode = deliveryShortCode(delivery) || explicitShortCode(delivery);
  const shortCode = existingCode.length === SHORT_CODE_LENGTH
    ? existingCode
    : await uniqueShortCode(env, {
        deliveryId: delivery.id,
        baseSlug: delivery.base_slug || '',
        folderName: delivery.folder_name || '',
        clientName: delivery.client_name || '',
        title: delivery.title || ''
      });

  let displayPassword = rotatePassword ? '' : await deliveryPasswordForDisplay(delivery, env);
  if (customPassword) displayPassword = customPassword;

  const hasStoredHash = !!(String(delivery.password_hash || '').trim() && String(delivery.password_salt || '').trim());
  if (!displayPassword && hasStoredHash && !rotatePassword) {
    return json({
      error: 'This delivery already has a hashed password but no recoverable display password. Create a fresh delivery link instead.'
    }, 409);
  }
  if (!displayPassword) {
    displayPassword = await generateGalleryPassword({
      deliveryId: delivery.id,
      baseSlug: delivery.base_slug || '',
      folderName: delivery.folder_name || '',
      clientName: delivery.client_name || '',
      title: delivery.title || ''
    }, shortCode);
  }

  // Password history is no longer grown here (the View Links history
  // UI and restore flow were removed). Any existing history value is
  // preserved verbatim so stored data and the generated-text marker
  // round-trip unchanged, but refresh/custom-password no longer add
  // new entries.
  const password_history = deliveryPasswordHistory(delivery);

  const deliveryDone = !!delivery.delivery_done;
  const messageInput = deliveryMessageInput({
    title: delivery.title ?? 'Ms.',
    clientName: delivery.client_name || '',
    folderName: delivery.folder_name,
    eventDate: delivery.event_date,
    shortCode,
    password: displayPassword,
    deliveryDone
  });
  const generatedText = buildDeliveryMessage(messageInput);
  const generatedTextIg = generatedText;
  const redactedMessage = buildDeliveryMessage({ ...messageInput, password: '[protected]' });
  const storedGeneratedTextIg = await withPasswordHistoryMarker(redactedMessage, password_history, displayPassword, env);
  const patch = {
    short_code: shortCode,
    password: '',
    generated_text_whatsapp: redactedMessage,
    generated_text_instagram: storedGeneratedTextIg,
    password_history
  };

  if (!hasStoredHash || rotatePassword || customPassword) {
    Object.assign(patch, await hashGalleryPassword(displayPassword));
    patch.password_version = deliveryPasswordVersion(delivery) + 1;
    patch.password_set_by_client = false;
  }

  let repairedRows;
  try {
    repairedRows = await supabaseFetch(
      env,
      `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patch)
      }
    );
  } catch (error) {
    if (!isSchemaError(error)) throw error;
    delete patch.password_history;
    delete patch.password_version;
    delete patch.password_set_by_client;
    repairedRows = await supabaseFetch(
      env,
      `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patch)
      }
    );
  }

  const repaired = Array.isArray(repairedRows) ? repairedRows[0] : repairedRows;

  await supabaseFetch(
    env,
    `/rest/v1/delivery_links?delivery_id=eq.${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ short_path: `/${shortCode}` })
    }
  ).catch((error) => {
    if (!isSchemaError(error)) throw error;
  });

  return json({
    ok: true,
    shortCode,
    shortUrl: `/${shortCode}`,
    shortLink: `${PUBLIC_SITE}/${shortCode}`,
    password: displayPassword,
    generatedText,
    delivery: {
      ...delivery,
      ...(repaired || {}),
      password: displayPassword,
      short_code: shortCode,
      delivery_url: `/${shortCode}`,
      short_url: `/${shortCode}`,
      generated_text_whatsapp: generatedText,
      generated_text_instagram: generatedTextIg,
      password_history,
      needs_secure_repair: false
    }
  });
}


async function syncDeliveryDateToInvoice(env, delivery, nextEventDate, isVendorDelivery = false) {
  if (!delivery?.id || !nextEventDate || isVendorDelivery || !/^\d{4}-\d{2}-\d{2}$/.test(nextEventDate)) return;
  try {
    const invoice = await findInvoiceForDelivery(env, delivery);
    if (!invoice?.id || invoiceRecordType(invoice) === 'vendor') return;
    const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? { ...invoice.invoice_data } : {};
    const sessions = Array.isArray(data.sessions) ? data.sessions.map((s) => ({ ...s })) : [];
    const sessionId = String(delivery.session_id || '').trim();
    const nowIso = new Date().toISOString();
    let invoiceDate = String(invoice.event_date || '').trim();
    let changed = false;

    if (sessions.length > 1) {
      // Shared gallery has no session scope; never guess which session moved.
      if (!sessionId) return;
      const index = sessions.findIndex((s) => String(s?.id || '').trim() === sessionId);
      if (index < 0) return;
      const previousDate = String(sessions[index].date || sessions[index].eventDate || '').trim();
      if (previousDate !== nextEventDate) {
        const history = Array.isArray(sessions[index].rescheduleHistory) ? [...sessions[index].rescheduleHistory] : [];
        if (previousDate) history.push({ fromDate: previousDate, toDate: nextEventDate, changedAt: nowIso, source: 'delivery' });
        sessions[index] = { ...sessions[index], date: nextEventDate, rescheduleHistory: history };
        data.sessions = sessions;
        changed = true;
      }
      const activeDates = sessions
        .filter((s) => String(s?.status || s?.state || '').toLowerCase() !== 'cancelled')
        .map((s) => String(s?.date || s?.eventDate || '').trim())
        .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
        .sort();
      if (activeDates.length) invoiceDate = activeDates[0];
    } else {
      if (sessions.length === 1) {
        const previousDate = String(sessions[0].date || sessions[0].eventDate || '').trim();
        if (previousDate !== nextEventDate) {
          const history = Array.isArray(sessions[0].rescheduleHistory) ? [...sessions[0].rescheduleHistory] : [];
          if (previousDate) history.push({ fromDate: previousDate, toDate: nextEventDate, changedAt: nowIso, source: 'delivery' });
          sessions[0] = { ...sessions[0], date: nextEventDate, rescheduleHistory: history };
          data.sessions = sessions;
          changed = true;
        }
      }
      if (invoiceDate !== nextEventDate) { invoiceDate = nextEventDate; changed = true; }
    }
    if (!changed && String(invoice.event_date || '').trim() === invoiceDate) return;
    await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(invoice.id)}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ event_date: invoiceDate || nextEventDate, invoice_data: data })
    });
  } catch (error) {
    console.warn('[sync-date] delivery->invoice sync failed:', error?.message || error);
  }
}

async function syncInvoiceDatesToDeliveries(env, savedInvoice) {
  if (!savedInvoice?.id || invoiceRecordType(savedInvoice) === 'vendor') return;
  const data = savedInvoice.invoice_data && typeof savedInvoice.invoice_data === 'object' ? savedInvoice.invoice_data : {};
  const eventKey = String(savedInvoice.event_key || data.event_key || '').trim();
  const invoiceDate = String(savedInvoice.event_date || '').trim();
  if (!eventKey) return;
  try {
    const rows = await supabaseFetch(env,
      `/rest/v1/deliveries?select=id,event_date,session_id,title&event_key=eq.${encodeURIComponent(eventKey)}&limit=20`
    ).catch(() => []);
    const deliveries = Array.isArray(rows) ? rows : [];
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    for (const delivery of deliveries) {
      if (!delivery?.id || String(delivery.title ?? '').trim() === '') continue;
      const sessionId = String(delivery.session_id || '').trim();
      let targetDate = '';
      if (sessionId && sessions.length) {
        const session = sessions.find((s) => String(s?.id || '').trim() === sessionId);
        targetDate = String(session?.date || session?.eventDate || '').trim();
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
        targetDate = invoiceDate;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate) || String(delivery.event_date || '').trim() === targetDate) continue;
      await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ event_date: targetDate })
      }).catch((error) => { if (!isSchemaError(error)) throw error; });
    }
  } catch (error) {
    console.warn('[sync-date] invoice->deliveries sync failed:', error?.message || error);
  }
}

async function handleDbUpdateDelivery(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  const id = String(body.id || body.deliveryId || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!id) return json({ error: 'Missing delivery id.' }, 400);

  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=*&id=eq.${encodeURIComponent(id)}&limit=1`
  );
  const delivery = Array.isArray(rows) ? rows[0] : rows;
  if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

  // Done-toggle path. A request carrying `deliveryDone` flips the
  // delivery-level completion flag and mirrors that state onto all
  // existing delivery_links rows. This keeps public link readiness
  // controlled by one top-level checkmark instead of per-service
  // "Done" checkboxes.
  if (body.deliveryDone !== undefined) {
    const nextDone = body.deliveryDone === true
      || body.deliveryDone === 'true'
      || body.deliveryDone === 1
      || body.deliveryDone === '1';
    try {
      const displayPassword = await deliveryPasswordForDisplay(delivery, env);
      const shortCode = deliveryShortCode(delivery) || explicitShortCode(delivery) || '';
      const messageInput = deliveryMessageInput({
        title: delivery.title ?? 'Ms.',
        clientName: delivery.client_name || '',
        folderName: delivery.folder_name,
        eventDate: delivery.event_date,
        shortCode,
        password: displayPassword,
        deliveryDone: nextDone
      });
      const generatedText = buildDeliveryMessage(messageInput);
      const generatedTextIg = generatedText;
      const redactedMessage = buildDeliveryMessage({ ...messageInput, password: '[protected]' });
      const passwordHistory = deliveryPasswordHistory(delivery);
      const storedGeneratedTextIg = await withPasswordHistoryMarker(redactedMessage, passwordHistory, displayPassword, env);

      const patched = await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ delivery_done: nextDone, generated_text_whatsapp: redactedMessage, generated_text_instagram: storedGeneratedTextIg })
      });
      const patchedRow = Array.isArray(patched) ? patched[0] : patched;
      let patchedLinks = [];
      try {
        patchedLinks = await supabaseFetch(env, `/rest/v1/delivery_links?delivery_id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ link_done: nextDone })
        });
      } catch (linkError) {
        if (!isSchemaError(linkError)) throw linkError;
      }
      return json({
        ok: true,
        delivery: {
          ...delivery,
          ...(patchedRow || {}),
          delivery_done: nextDone,
          generated_text_instagram: generatedTextIg,
          password_history: passwordHistory,
          links: Array.isArray(patchedLinks) ? patchedLinks : []
        }
      });
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      // The column is missing on this (un-migrated) schema. Surface
      // a clear, actionable error rather than silently no-op'ing.
      return json({ error: 'Database update required before updating delivery status.' }, 400);
    }
  }

  // Optional delivery metadata PATCH. Folder and event date edits
  // do not regenerate base_slug, short_code, or password — those are
  // owned by Repair Secure Link / Regenerate Password. If a column
  // is missing on a legacy schema we swallow the schema error so
  // the link rebuild still succeeds.
  let updatedFolderName = String(delivery.folder_name || '');
  let updatedEventDate = String(delivery.event_date || '');
  const deliveryPatch = {};
  const folderNameRaw = body.folderName ?? body.folder_name;
  if (folderNameRaw !== undefined && folderNameRaw !== null) {
    const trimmedFolder = String(folderNameRaw).trim();
    if (trimmedFolder && trimmedFolder !== String(delivery.folder_name || '').trim()) {
      deliveryPatch.folder_name = trimmedFolder;
      updatedFolderName = trimmedFolder;
    }
  }
  const eventDateRaw = body.eventDate ?? body.event_date;
  if (eventDateRaw !== undefined && eventDateRaw !== null) {
    const trimmedEventDate = String(eventDateRaw).trim();
    if (trimmedEventDate && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedEventDate)) {
      return json({ error: 'Event Date must be YYYY-MM-DD.' }, 400);
    }
    const nextEventDate = trimmedEventDate || null;
    if (String(nextEventDate || '') !== String(delivery.event_date || '').trim()) {
      deliveryPatch.event_date = nextEventDate;
      updatedEventDate = String(nextEventDate || '');
    }
  }

  // Optional vendor-name edit. Edit Links exposes a Vendor Name field
  // only for vendor-scoped deliveries. Older delivery rows do not carry
  // an explicit type, so use the exact linked invoice when available;
  // an empty honorific alone is never enough to classify a delivery as
  // vendor. base_slug / short_code / public routing are untouched.
  const vendorNameRaw = body.clientName ?? body.client_name ?? body.vendorName;
  const linkedInvoiceForEdit = vendorNameRaw === undefined || vendorNameRaw === null
    ? null
    : await findInvoiceForDelivery(env, delivery).catch(() => null);
  const isVendorDelivery = deliveryInvoiceAudience(
    delivery,
    linkedInvoiceForEdit ? [linkedInvoiceForEdit] : []
  ) === 'vendor';
  const vendorName = (vendorNameRaw === undefined || vendorNameRaw === null)
    ? ''
    : String(vendorNameRaw).trim();
  let updatedClientName = String(delivery.client_name || '');
  const applyVendorName = isVendorDelivery && !!vendorName
    && vendorName !== String(delivery.client_name || '').trim();
  if (applyVendorName) {
    deliveryPatch.client_name = vendorName;
    updatedClientName = vendorName;
  }

  if (Object.keys(deliveryPatch).length) {
    try {
      const patched = await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(deliveryPatch)
      });
      const patchedRow = Array.isArray(patched) ? patched[0] : patched;
      if (patchedRow) {
        updatedFolderName = String(patchedRow.folder_name || updatedFolderName || '');
        updatedEventDate = String(patchedRow.event_date || updatedEventDate || '');
      }
      if (deliveryPatch.event_date) {
        await syncDeliveryDateToInvoice(env, patchedRow || delivery, String(deliveryPatch.event_date), isVendorDelivery);
      }
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      // Column missing on a legacy schema. If event_date was the
      // incompatible field, retry a plain folder rename so older DBs
      // keep the behaviour this endpoint already supported.
      if (deliveryPatch.folder_name) {
        try {
          const patched = await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ folder_name: deliveryPatch.folder_name })
          });
          const patchedRow = Array.isArray(patched) ? patched[0] : patched;
          updatedFolderName = String(patchedRow?.folder_name || deliveryPatch.folder_name || delivery.folder_name || '');
        } catch (retryError) {
          if (!isSchemaError(retryError)) throw retryError;
          updatedFolderName = String(delivery.folder_name || '');
        }
      } else {
        updatedFolderName = String(delivery.folder_name || '');
      }
      // Drop the event-date edit and continue with the link rebuild.
      updatedEventDate = String(delivery.event_date || '');
    }
  }

  const links = Array.isArray(body.links) ? body.links : [];
  const cleanLinks = links
    .map((link) => {
      let isDone = !!delivery.delivery_done;
      if (typeof link.link_done === 'boolean') isDone = link.link_done;
      else if (typeof link.linkDone === 'boolean') isDone = link.linkDone;
      else if (typeof link.done === 'boolean') isDone = link.done;
      else if (link.link_done === 'true' || link.linkDone === 'true' || link.done === 'true') isDone = true;
      return {
        service: cleanService(link.service),
        originalUrl: normalizeUrl(link.originalUrl || link.original_url || link.url),
        link_done: isDone
      };
    })
    .filter((link) => link.service && link.originalUrl);

  await supabaseFetch(env, `/rest/v1/delivery_links?delivery_id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  }).catch(() => {});

  const shortCode = deliveryShortCode(delivery) || explicitShortCode(delivery);
  const displayPassword = await deliveryPasswordForDisplay(delivery, env);
  const deliveryDone = !!delivery.delivery_done;
  const messageInput = displayPassword && shortCode
    ? deliveryMessageInput({
        title: delivery.title ?? 'Ms.',
        clientName: updatedClientName || delivery.client_name || '',
        folderName: updatedFolderName,
        eventDate: updatedEventDate,
        shortCode,
        password: displayPassword,
        deliveryDone
      })
    : null;
  const generatedText = messageInput
    ? buildDeliveryMessage(messageInput)
    : stripPasswordHistoryMarker(delivery.generated_text_whatsapp);
  const generatedTextIg = messageInput
    ? generatedText
    : stripPasswordHistoryMarker(delivery.generated_text_instagram);
  const redactedMessage = messageInput
    ? buildDeliveryMessage({ ...messageInput, password: '[protected]' })
    : generatedText;
  const passwordHistory = deliveryPasswordHistory(delivery);
  const storedGeneratedTextIg = await withPasswordHistoryMarker(redactedMessage, passwordHistory, displayPassword, env);

  if (redactedMessage || storedGeneratedTextIg) {
    await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        generated_text_whatsapp: redactedMessage,
        generated_text_instagram: storedGeneratedTextIg
      })
    }).catch((error) => {
      if (!isSchemaError(error)) throw error;
    });
  }

  const insertedLinks = cleanLinks.length ? await supabaseFetch(env, '/rest/v1/delivery_links', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(cleanLinks.map((link) => ({
      delivery_id: id,
      service: link.service,
      original_url: link.originalUrl,
      // Per-delivery unique slug (mirrors handleSave): suffix the
      // unique short_code so the (service, slug) unique index never
      // collides with another delivery reusing the same base_slug.
      // Falls back to the bare base_slug only when no short_code is
      // available (un-repaired legacy row), matching prior behaviour.
      slug: shortCode ? `${delivery.base_slug || ''}-${shortCode}` : (delivery.base_slug || ''),
      short_path: shortCode ? `/${shortCode}` : '',
      link_done: link.link_done
    })))
  }) : [];

  // Best-effort mirror of the vendor name onto the linked vendor
  // invoice so the two event-scoped copies stay in sync. Only runs
  // for a vendor delivery whose name actually changed. The invoice
  // is located using the delivery's PRE-rename fields — the in-memory
  // `delivery` row still holds the OLD client_name, so the existing
  // vendor invoice is found via delivery_id cross-ref / event_key /
  // client_id / old name. We patch ONLY client_name and ONLY when the
  // matched invoice is itself vendor-scoped, so a client invoice is
  // never touched. Any failure (no vendor invoice, schema, network)
  // is logged but never fails the Save Links request.
  if (applyVendorName) {
    try {
      const linkedInvoice = linkedInvoiceForEdit || await findInvoiceForDelivery(env, delivery);
      if (linkedInvoice?.id && invoiceRecordType(linkedInvoice) === 'vendor') {
        await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(linkedInvoice.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ client_name: vendorName })
        });
      }
    } catch (error) {
      console.warn('[db-update-delivery] vendor name mirror to invoice failed:', error?.message || error);
    }
  }

  return json({
    ok: true,
    delivery: {
      ...delivery,
      client_name: updatedClientName,
      folder_name: updatedFolderName,
      event_date: updatedEventDate,
      generated_text_whatsapp: generatedText,
      generated_text_instagram: generatedTextIg,
      password_history: passwordHistory,
      links: Array.isArray(insertedLinks) ? insertedLinks : [],
    },
  });
}

async function handleDbPasswordChange(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  const nextPassword = String(body.newPassword || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (nextPassword.length < 4) return json({ error: 'Use at least 4 characters.' }, 400);
  if (nextPassword.length > 72) return json({ error: 'Use 72 characters or fewer.' }, 400);
  return json({ error: 'Admin password is managed in deployment settings and cannot be changed here.' }, 400);
}

// Cascade-delete a client and every record that belongs to them.
//
// Body shape (JSON):
//   { id: "<uuid> | legacy:<normalized>", name?: "<display name>", password?: "..." }
//
// Match strategy mirrors how /api/db buckets records into client
// summaries: a real client_id wins; otherwise we fall back to the
// denormalized client_name string. We delete by both filters when
// available so legacy rows missing client_id (older imports) are not
// left orphaned. Slug, password-hash, and salt logic are untouched —
// this handler only issues PostgREST DELETEs.
async function handleClientDelete(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);

  const rawId = String(body.id || body.client_id || '').trim();
  const clientName = String(body.name || body.client_name || '').trim();
  const isRealId = !!rawId && !rawId.startsWith('legacy:');
  if (!isRealId && !clientName) return json({ error: 'Missing client id or name.' }, 400);

  const filters = [];
  if (isRealId) filters.push(`client_id=eq.${encodeURIComponent(rawId)}`);
  if (clientName) filters.push(`client_name=eq.${encodeURIComponent(clientName)}`);

  // Step 1: collect all delivery ids that match any filter so we can
  // clean their dependent rows (delivery_links, delivery_access_logs)
  // before deleting the deliveries themselves. delivery_links and
  // delivery_access_logs only carry delivery_id, not client_id, so we
  // cannot delete them by client filter directly.
  const deliveryIds = new Set();
  for (const filter of filters) {
    try {
      const rows = await supabaseFetch(env, `/rest/v1/deliveries?select=id&${filter}`);
      (Array.isArray(rows) ? rows : []).forEach((row) => {
        if (row?.id) deliveryIds.add(String(row.id));
      });
    } catch (error) {
      if (!isSchemaError(error)) throw error;
    }
  }

  if (deliveryIds.size > 0) {
    for (const delId of deliveryIds) {
      await deleteDeliveryR2Prefix(env, delId).catch(() => {});
      await deleteDeliveryHighlightsR2Prefix(env, delId).catch(() => {});
    }
    const inList = [...deliveryIds].map((id) => encodeURIComponent(id)).join(',');
    await supabaseFetch(env, `/rest/v1/delivery_access_logs?delivery_id=in.(${inList})`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
    await supabaseFetch(env, `/rest/v1/delivery_links?delivery_id=in.(${inList})`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
    await supabaseFetch(env, `/rest/v1/deliveries?id=in.(${inList})`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
  }

  // Step 2: collect all matching invoice ids so we also remove their
  // uploaded payment-proof images from Supabase Storage before deleting
  // the invoice rows (avoiding orphan objects in the payment-proofs bucket).
  const invoiceIds = new Set();
  for (const filter of filters) {
    try {
      const invRows = await supabaseFetch(env, `/rest/v1/invoices?select=id&${filter}`);
      (Array.isArray(invRows) ? invRows : []).forEach((row) => {
        if (row?.id) invoiceIds.add(String(row.id));
      });
    } catch (error) {
      if (!isSchemaError(error)) throw error;
    }
  }
  if (invoiceIds.size > 0) {
    const invInList = [...invoiceIds].map((id) => encodeURIComponent(id)).join(',');
    const proofs = await supabaseFetch(
      env,
      `/rest/v1/payment_proofs?select=image_path&invoice_id=in.(${invInList})`
    ).catch((error) => isSchemaError(error) ? [] : []);
    await Promise.allSettled((Array.isArray(proofs) ? proofs : [])
      .map((proof) => String(proof?.image_path || '').trim())
      .filter(Boolean)
      .map((path) => paymentProofStorageRequest(env, path, { method: 'DELETE' })));
  }

  for (const filter of filters) {
    await supabaseFetch(env, `/rest/v1/invoices?${filter}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
  }
  // Step 3: drop the canonical client row last so the per-record
  // FK ON DELETE SET NULL doesn't dirty the records we've already
  // queued for deletion. Legacy buckets have no client row to drop.
  if (isRealId) {
    await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(rawId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
  }

  return json({ ok: true });
}


function normalizeInvoicePayload(raw = {}) {
  const data = raw.invoice_data && typeof raw.invoice_data === 'object' ? { ...raw.invoice_data } : {};
  const status = ['invoice', 'deposit', 'paid'].includes(String(raw.status || '').toLowerCase()) ? String(raw.status).toLowerCase() : 'invoice';
  const cleanMoney = (v) => Math.max(0, Math.round(Number(v) || 0));
  const eventKeyRaw = String(raw.event_key || raw.eventKey || '').trim().slice(0, 80);
  const invoiceType = String(raw.invoice_type || raw.invoiceType || data.invoiceType || '').trim().toLowerCase() === 'vendor'
    ? 'vendor'
    : 'client';
  data.invoiceType = invoiceType;
  // Belt-and-suspenders: also mirror the event grouping key into the
  // invoice_data jsonb blob. The blob has always existed on the
  // invoices table, so it survives a stripped event_key column on
  // pre-part-6 schemas. handleDbSearch reads invoice_data.event_key
  // as a fallback when the column is missing/null, keeping the /db
  // grouping pass functional even when the migration hasn't been
  // applied yet. We never overwrite a non-empty existing value.
  if (eventKeyRaw && !data.event_key) data.event_key = eventKeyRaw;
  const payload = {
    client_title: String(raw.client_title ?? 'Ms.').slice(0, 20),
    client_name: String(raw.client_name || '').trim().slice(0, 160),
    client_contact: String(raw.client_contact || '').trim().slice(0, 240),
    invoice_date: String(raw.invoice_date || '').trim().slice(0, 40),
    event_date: String(raw.event_date || '').trim().slice(0, 40),
    event_time: String(raw.event_time || '').trim().slice(0, 40),
    venue: String(raw.venue || '').trim().slice(0, 240),
    status,
    grand_total: cleanMoney(raw.grand_total),
    deposit_amount: cleanMoney(raw.deposit_amount),
    paid_amount: cleanMoney(raw.paid_amount),
    balance_due: cleanMoney(raw.balance_due),
    invoice_data: data
  };
  if (eventKeyRaw) payload.event_key = eventKeyRaw;
  return payload;
}

async function handleInvoiceSave(request, env) {
  const body = await request.json();
  const password = String(body.password || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);

  const invoice = normalizeInvoicePayload(body.invoice || {});
  if (!invoice.client_name) return json({ error: 'Client name is required.' }, 400);
  const id = String((body.invoice || {}).id || '').trim();
  let existingInvoice = null;
  if (id) {
    existingInvoice = await supabaseFetch(env, `/rest/v1/invoices?select=*&id=eq.${encodeURIComponent(id)}&limit=1`)
      .then((rows) => Array.isArray(rows) ? rows[0] : rows)
      .catch(() => null);
  }
  const client = await findOrCreateClient(env, {
    title: invoice.client_title,
    name: invoice.client_name,
    contact: invoice.client_contact
  }, String(body.clientId || '').trim() || existingInvoice?.client_id || '');
  const linkedInvoice = client?.id ? { ...invoice, client_id: String(client.id) } : invoice;
  const invoiceWithoutClient = { ...invoice };
  // Schema-tolerant retry layers: stripping event_key (missing on
  // pre-part-6 schemas) and stripping client_id (missing on the
  // earliest schemas). We try the richest payload first and fall
  // back step by step on isSchemaError.
  //
  // The retained event_key still lives in invoice_data.event_key
  // (set by normalizeInvoicePayload), so even when the column is
  // stripped here the grouping key is preserved on disk and
  // handleDbSearch can recover it for /db's merge pass.
  const stripEventKey = (record) => {
    const next = { ...record };
    delete next.event_key;
    return next;
  };
  // Track whether the event_key column had to be dropped to land
  // the row. The frontend uses this to surface a clear "DB
  // migration part 6 not applied" warning instead of silently
  // creating a row that won't group on /db.
  const requestedEventKey = !!invoice.event_key;
  let eventKeyColumnMissing = false;
  // Tagged variants: each pair carries the payload + whether the
  // event_key column was stripped from it. We test all column-
  // present variants first so the column gets used whenever the
  // schema supports it.
  const variants = [
    { record: linkedInvoice, stripped: false },
    { record: stripEventKey(linkedInvoice), stripped: true },
    { record: invoiceWithoutClient, stripped: false },
    { record: stripEventKey(invoiceWithoutClient), stripped: true }
  ];

  if (id) {
    let rows;
    let lastError = null;
    for (const variant of variants) {
      try {
        rows = await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(variant.record)
        });
        if (variant.stripped && requestedEventKey) eventKeyColumnMissing = true;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (!isSchemaError(error)) throw error;
      }
    }
    if (lastError) throw lastError;
    const saved = Array.isArray(rows) ? rows[0] : rows;
    if (eventKeyColumnMissing) {
      console.warn('[invoices-save] event_key column missing — apply db-migration-part-6.sql');
    }
    await confirmPendingPaymentProofsForInvoice(env, saved, existingInvoice);
    await syncInvoiceDatesToDeliveries(env, saved);
    return json({ ok: true, invoice: saved, ...(eventKeyColumnMissing ? { migrationMissing: 'invoices.event_key' } : {}) });
  }

  let rows;
  let lastError = null;
  for (const variant of variants) {
    try {
      rows = await supabaseFetch(env, '/rest/v1/invoices', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(variant.record)
      });
      if (variant.stripped && requestedEventKey) eventKeyColumnMissing = true;
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (!isSchemaError(error)) throw error;
    }
  }
  if (lastError) throw lastError;
  const saved = Array.isArray(rows) ? rows[0] : rows;
  if (eventKeyColumnMissing) {
    console.warn('[invoices-save] event_key column missing — apply db-migration-part-6.sql');
  }
  await confirmPendingPaymentProofsForInvoice(env, saved, existingInvoice);
  await syncInvoiceDatesToDeliveries(env, saved);
  return json({ ok: true, invoice: saved, ...(eventKeyColumnMissing ? { migrationMissing: 'invoices.event_key' } : {}) });
}

async function handleInvoiceGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const id = String(url.searchParams.get('id') || '').trim();
  if (!id) return json({ error: 'Missing invoice id.' }, 400);
  const rows = await supabaseFetch(env, `/rest/v1/invoices?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
  const invoice = Array.isArray(rows) ? rows[0] : rows;
  if (!invoice) return json({ error: 'Invoice not found.' }, 404);
  return json({ ok: true, invoice });
}

function requireProofingBucket(env) {
  if (!env.PROOFING_BUCKET) {
    throw new Error('R2 bucket PROOFING_BUCKET is not bound.');
  }
  return env.PROOFING_BUCKET;
}

function cleanPrintPhotoFilename(name = '') {
  const base = String(name || '').trim().split(/[\\/]/).pop() || 'photo.jpg';
  return base.slice(0, 180);
}

function sanitizeR2KeySegment(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'photo';
}

async function deleteDeliveryR2Prefix(env, deliveryId) {
  if (!env.PROOFING_BUCKET || !deliveryId) return;
  const prefix = `deliveries/${deliveryId}/`;
  let cursor = undefined;
  do {
    const listed = await env.PROOFING_BUCKET.list({ prefix, cursor });
    const keys = (listed?.objects || []).map((obj) => obj.key).filter(Boolean);
    if (keys.length) await env.PROOFING_BUCKET.delete(keys);
    cursor = listed?.truncated ? listed.cursor : undefined;
  } while (cursor);
}

const MAX_SNEAK_PEEK_HIGHLIGHTS = 6;
const MAX_HIGHLIGHT_UPLOAD_BYTES = 6 * 1024 * 1024;

async function deleteDeliveryHighlightsR2Prefix(env, deliveryId) {
  if (!env.PROOFING_BUCKET || !deliveryId) return;
  const prefix = `highlights/${deliveryId}/`;
  let cursor = undefined;
  do {
    const listed = await env.PROOFING_BUCKET.list({ prefix, cursor });
    const keys = (listed?.objects || []).map((obj) => obj.key).filter(Boolean);
    if (keys.length) await env.PROOFING_BUCKET.delete(keys);
    cursor = listed?.truncated ? listed.cursor : undefined;
  } while (cursor);
}

function normalizeFocalPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round(n)));
}

async function loadHighlightsForDelivery(env, deliveryId) {
  if (!deliveryId) return [];
  try {
    const rows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id,delivery_id,role,r2_key,filename,sort_order,width,height,bytes,focal_x,focal_y,created_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&order=sort_order.asc,created_at.asc`
    );
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    if (/focal_x|focal_y|42703/i.test(String(err?.message || ''))) {
      const rows = await supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?select=id,delivery_id,role,r2_key,filename,sort_order,width,height,bytes,created_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&order=sort_order.asc,created_at.asc`
      );
      return Array.isArray(rows) ? rows : [];
    }
    throw err;
  }
}

function serializeDeliveryHighlight(row, slug = '', isAdmin = false, guestCode = '') {
  const cleanGuest = cleanGuestCode(guestCode);
  const imageUrl = isAdmin
    ? `/api/delivery-highlight-image?id=${encodeURIComponent(row.id)}`
    : (cleanGuest
      ? `/api/public-highlight-image?guestCode=${encodeURIComponent(cleanGuest)}&id=${encodeURIComponent(row.id)}`
      : `/api/public-highlight-image?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(row.id)}`);
  return {
    id: String(row.id),
    role: String(row.role || 'peek') === 'cover' ? 'cover' : 'peek',
    filename: String(row.filename || ''),
    sort_order: Number(row.sort_order || 0),
    width: Number.isFinite(Number(row.width)) && Number(row.width) > 0 ? Math.round(Number(row.width)) : null,
    height: Number.isFinite(Number(row.height)) && Number(row.height) > 0 ? Math.round(Number(row.height)) : null,
    bytes: Math.max(0, Math.round(Number(row.bytes) || 0)),
    focalX: normalizeFocalPercent(row.focal_x),
    focalY: normalizeFocalPercent(row.focal_y),
    created_at: row.created_at || null,
    imageUrl
  };
}

function detectHighlightImageFormat(bytes, declaredType = '') {
  if (hasValidImageSignature(bytes, 'webp')) return { ext: 'webp', contentType: 'image/webp' };
  if (hasValidImageSignature(bytes, 'jpg')) return { ext: 'jpg', contentType: 'image/jpeg' };
  if (hasValidImageSignature(bytes, 'png')) return { ext: 'png', contentType: 'image/png' };
  return null;
}

async function handleAdminDeliveryHighlightsGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
  if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);
  try {
    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);
    const rows = await loadHighlightsForDelivery(env, delivery.id);
    const highlights = rows.map((row) => serializeDeliveryHighlight(row, '', true));
    return json({
      ok: true,
      highlights,
      cover: highlights.find((h) => h.role === 'cover') || null,
      peeks: highlights.filter((h) => h.role === 'peek')
    });
  } catch (error) {
    if (isSchemaError(error)) {
      return json({ ok: true, highlights: [], cover: null, peeks: [], migrationMissing: true });
    }
    return json({ error: publicServerError('delivery-highlights-get', error, 'Could not load highlights.') }, 500);
  }
}

async function handleAdminDeliveryHighlightUpload(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const form = await request.formData();
    const deliveryId = String(form.get('deliveryId') || '').trim();
    const roleRaw = String(form.get('role') || 'peek').trim().toLowerCase();
    const role = roleRaw === 'cover' ? 'cover' : 'peek';
    const file = form.get('file');
    const filename = cleanPrintPhotoFilename(form.get('filename') || file?.name || `${role}.webp`);
    const widthNum = Number(form.get('width') || 0);
    const heightNum = Number(form.get('height') || 0);
    const width = Number.isFinite(widthNum) && widthNum > 0 && widthNum <= 10000 ? Math.round(widthNum) : null;
    const height = Number.isFinite(heightNum) && heightNum > 0 && heightNum <= 10000 ? Math.round(heightNum) : null;

    if (!deliveryId || !file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'Missing deliveryId or image file.' }, 400);
    }
    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    const rawBuffer = await file.arrayBuffer();
    if (!rawBuffer.byteLength || rawBuffer.byteLength > MAX_HIGHLIGHT_UPLOAD_BYTES) {
      return json({ error: 'Compressed highlight must be under 6 MB.' }, 400);
    }
    const uint8 = new Uint8Array(rawBuffer);
    const detected = detectHighlightImageFormat(uint8, String(file.type || ''));
    if (!detected) {
      return json({ error: 'Invalid image file content. Upload a WebP, JPEG, or PNG image.' }, 400);
    }

    const existing = await loadHighlightsForDelivery(env, delivery.id);
    const existingCover = existing.find((row) => row.role === 'cover') || null;
    if (role === 'peek' && existing.length >= MAX_SNEAK_PEEK_HIGHLIGHTS) {
      return json({ error: `Maximum ${MAX_SNEAK_PEEK_HIGHLIGHTS} hero highlight photos per delivery.` }, 400);
    }

    const nextSortOrder = role === 'cover'
      ? 0
      : (existing.reduce((max, item) => Math.max(max, Number(item.sort_order || 0)), 0) + 1);
    const r2Key = `highlights/${delivery.id}/${crypto.randomUUID()}-${role}.${detected.ext}`;

    await bucket.put(r2Key, uint8, {
      httpMetadata: {
        contentType: detected.contentType,
        cacheControl: 'private, max-age=2592000, immutable'
      }
    });

    try {
      if (role === 'cover' && existingCover?.id) {
        await supabaseFetch(
          env,
          `/rest/v1/delivery_highlights?delivery_id=eq.${encodeURIComponent(delivery.id)}&role=eq.cover`,
          { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
        );
      }
      const inserted = await supabaseFetch(env, '/rest/v1/delivery_highlights', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          delivery_id: delivery.id,
          role,
          r2_key: r2Key,
          filename,
          sort_order: nextSortOrder,
          width,
          height,
          bytes: uint8.byteLength
        })
      });
      const row = Array.isArray(inserted) ? inserted[0] : inserted;
      if (role === 'cover' && existingCover?.r2_key && existingCover.r2_key !== r2Key) {
        await bucket.delete(existingCover.r2_key).catch(() => {});
      }
      return json({ ok: true, highlight: serializeDeliveryHighlight(row, '', true) });
    } catch (dbErr) {
      await bucket.delete(r2Key).catch(() => {});
      throw dbErr;
    }
  } catch (error) {
    return json({ error: publicServerError('delivery-highlight-upload', error, 'Could not upload highlight.') }, 500);
  }
}

async function handleAdminDeliveryHighlightFromPrint(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    const printPhotoId = String(body.printPhotoId || '').trim();
    const roleRaw = String(body.role || 'peek').trim().toLowerCase();
    const role = roleRaw === 'cover' ? 'cover' : 'peek';
    if (!deliveryId || !printPhotoId) {
      return json({ error: 'Missing deliveryId or printPhotoId.' }, 400);
    }

    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    const printRows = await supabaseFetch(
      env,
      `/rest/v1/print_photos?select=id,delivery_id,filename,r2_key&id=eq.${encodeURIComponent(printPhotoId)}&delivery_id=eq.${encodeURIComponent(delivery.id)}&limit=1`
    );
    const printPhoto = Array.isArray(printRows) ? printRows[0] : printRows;
    if (!printPhoto?.id || !printPhoto?.r2_key) {
      return json({ error: 'Print photo not found.' }, 404);
    }

    const existing = await loadHighlightsForDelivery(env, delivery.id);
    const existingCover = existing.find((row) => row.role === 'cover') || null;
    if (role === 'peek' && existing.length >= MAX_SNEAK_PEEK_HIGHLIGHTS) {
      return json({ error: `Maximum ${MAX_SNEAK_PEEK_HIGHLIGHTS} hero highlight photos per delivery.` }, 400);
    }

    const sourceObj = await bucket.get(printPhoto.r2_key);
    if (!sourceObj) return json({ error: 'Source print photo not found in storage.' }, 404);
    const rawBuffer = await sourceObj.arrayBuffer();
    if (!rawBuffer.byteLength || rawBuffer.byteLength > MAX_HIGHLIGHT_UPLOAD_BYTES) {
      return json({ error: 'Source image is empty or exceeds 6 MB.' }, 400);
    }
    const uint8 = new Uint8Array(rawBuffer);
    const detected = detectHighlightImageFormat(uint8, String(sourceObj.httpMetadata?.contentType || ''));
    if (!detected) {
      return json({ error: 'Unsupported source image format.' }, 400);
    }

    const filename = cleanPrintPhotoFilename(printPhoto.filename || `${role}.${detected.ext}`);
    const nextSortOrder = role === 'cover'
      ? 0
      : (existing.reduce((max, item) => Math.max(max, Number(item.sort_order || 0)), 0) + 1);
    const r2Key = `highlights/${delivery.id}/${crypto.randomUUID()}-${role}.${detected.ext}`;

    await bucket.put(r2Key, uint8, {
      httpMetadata: {
        contentType: detected.contentType,
        cacheControl: 'private, max-age=2592000, immutable'
      }
    });

    try {
      if (role === 'cover' && existingCover?.id) {
        await supabaseFetch(
          env,
          `/rest/v1/delivery_highlights?delivery_id=eq.${encodeURIComponent(delivery.id)}&role=eq.cover`,
          { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
        );
      }
      const inserted = await supabaseFetch(env, '/rest/v1/delivery_highlights', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          delivery_id: delivery.id,
          role,
          r2_key: r2Key,
          filename,
          sort_order: nextSortOrder,
          width: null,
          height: null,
          bytes: uint8.byteLength
        })
      });
      const row = Array.isArray(inserted) ? inserted[0] : inserted;
      if (role === 'cover' && existingCover?.r2_key && existingCover.r2_key !== r2Key) {
        await bucket.delete(existingCover.r2_key).catch(() => {});
      }
      return json({ ok: true, highlight: serializeDeliveryHighlight(row, '', true) });
    } catch (dbErr) {
      await bucket.delete(r2Key).catch(() => {});
      throw dbErr;
    }
  } catch (error) {
    return json({ error: publicServerError('delivery-highlight-from-print', error, 'Could not promote print photo to highlight.') }, 500);
  }
}

async function handleAdminDeliveryHighlightsShuffleFromPrint(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    const requestedCount = Number(body.count || MAX_SNEAK_PEEK_HIGHLIGHTS);
    const cap = Math.max(1, Math.min(MAX_SNEAK_PEEK_HIGHLIGHTS, Math.floor(Number.isFinite(requestedCount) ? requestedCount : MAX_SNEAK_PEEK_HIGHLIGHTS)));
    if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);

    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    const selectedRows = await supabaseFetch(
      env,
      `/rest/v1/print_photos?select=id,delivery_id,filename,r2_key&delivery_id=eq.${encodeURIComponent(delivery.id)}&selected=eq.true&limit=1000`
    );
    const pool = (Array.isArray(selectedRows) ? selectedRows : []).filter((row) => row?.id && row?.r2_key);
    if (!pool.length) {
      return json({ error: 'No selected print photos available to shuffle.' }, 400);
    }

    // Fisher-Yates shuffle using crypto randomness
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const randArr = new Uint32Array(1);
      crypto.getRandomValues(randArr);
      const j = randArr[0] % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const chosen = shuffled.slice(0, cap);

    const staged = [];
    for (let i = 0; i < chosen.length; i += 1) {
      const item = chosen[i];
      const sourceObj = await bucket.get(item.r2_key);
      if (!sourceObj) continue;
      const rawBuffer = await sourceObj.arrayBuffer();
      if (!rawBuffer.byteLength || rawBuffer.byteLength > MAX_HIGHLIGHT_UPLOAD_BYTES) continue;
      const uint8 = new Uint8Array(rawBuffer);
      const detected = detectHighlightImageFormat(uint8, String(sourceObj.httpMetadata?.contentType || ''));
      if (!detected) continue;

      const r2Key = `highlights/${delivery.id}/${crypto.randomUUID()}-peek.${detected.ext}`;
      await bucket.put(r2Key, uint8, {
        httpMetadata: {
          contentType: detected.contentType,
          cacheControl: 'private, max-age=2592000, immutable'
        }
      });
      staged.push({
        delivery_id: delivery.id,
        role: 'peek',
        r2_key: r2Key,
        filename: cleanPrintPhotoFilename(item.filename || `hero-${i + 1}.${detected.ext}`),
        sort_order: i + 1,
        width: null,
        height: null,
        bytes: uint8.byteLength
      });
    }

    if (!staged.length) {
      return json({ error: 'Could not read any selected print photos from storage.' }, 404);
    }

    const existing = await loadHighlightsForDelivery(env, delivery.id);

    try {
      await supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?delivery_id=eq.${encodeURIComponent(delivery.id)}`,
        { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
      );
      const inserted = await supabaseFetch(env, '/rest/v1/delivery_highlights', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(staged)
      });
      const newRows = Array.isArray(inserted) ? inserted : (inserted ? [inserted] : []);
      for (const old of existing) {
        if (old?.r2_key && String(old.r2_key).startsWith(`highlights/${delivery.id}/`)) {
          await bucket.delete(old.r2_key).catch(() => {});
        }
      }
      return json({
        ok: true,
        addedCount: newRows.length,
        highlights: newRows.map((row) => serializeDeliveryHighlight(row, '', true))
      });
    } catch (dbErr) {
      for (const item of staged) {
        await bucket.delete(item.r2_key).catch(() => {});
      }
      throw dbErr;
    }
  } catch (error) {
    return json({ error: publicServerError('delivery-highlights-shuffle-from-print', error, 'Could not shuffle hero highlights from print selection.') }, 500);
  }
}

async function handleAdminDeliveryHighlightDelete(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    const id = String(body.id || '').trim();
    const clearAll = Boolean(body.clearAll);
    if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);

    if (clearAll) {
      await deleteDeliveryHighlightsR2Prefix(env, deliveryId);
      await supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?delivery_id=eq.${encodeURIComponent(deliveryId)}`,
        { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
      );
      return json({ ok: true, cleared: true });
    }

    if (!id) return json({ error: 'Missing highlight id.' }, 400);
    const rows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id,delivery_id,r2_key&id=eq.${encodeURIComponent(id)}&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=1`
    );
    const target = Array.isArray(rows) ? rows[0] : rows;
    if (!target?.id) return json({ error: 'Highlight not found.' }, 404);

    await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?id=eq.${encodeURIComponent(target.id)}&delivery_id=eq.${encodeURIComponent(deliveryId)}`,
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } }
    );
    if (target.r2_key && String(target.r2_key).startsWith(`highlights/${deliveryId}/`)) {
      await bucket.delete(target.r2_key).catch(() => {});
    }
    return json({ ok: true, deletedId: target.id });
  } catch (error) {
    return json({ error: publicServerError('delivery-highlight-delete', error, 'Could not delete highlight.') }, 500);
  }
}

async function handleAdminDeliveryHighlightFocalUpdate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    const id = String(body.id || '').trim();
    if (!deliveryId || !id) return json({ error: 'Missing deliveryId or highlight id.' }, 400);

    const focalX = normalizeFocalPercent(body.focalX);
    const focalY = normalizeFocalPercent(body.focalY);

    try {
      await supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?id=eq.${encodeURIComponent(id)}&delivery_id=eq.${encodeURIComponent(deliveryId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ focal_x: focalX, focal_y: focalY }),
        },
      );
    } catch (err) {
      if (/focal_x|focal_y|42703/i.test(String(err?.message || ''))) {
        return json({ error: 'Database update required before saving photo framing.' }, 503);
      }
      throw err;
    }

    return json({ ok: true, id, focalX, focalY });
  } catch (error) {
    return json({ error: publicServerError('delivery-highlight-focal', error, 'Could not save photo framing.') }, 500);
  }
}

async function handleDeliveryHighlightImageGet(request, env, isPublic = false) {
  try {
    const bucket = requireProofingBucket(env);
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '').trim();
    if (!id) return new Response('Missing id.', { status: 400 });

    let allowedDeliveryId = null;
    if (isPublic) {
      const limited = enforceRateLimit(request, 'public-highlight-image', { limit: 120, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 }, false);
      if (limited) return limited;
      const guestCode = cleanGuestCode(url.searchParams.get('guestCode') || '');
      if (guestCode) {
        if (!getCookie(request, ADMIN_SESSION_COOKIE) && !getCookie(request, GUEST_SESSION_COOKIE)) {
          return new Response('Unauthorized.', { status: 401 });
        }
        const isAdmin = await verifyAdminSessionCookie(request, env);
        const delivery = await getDeliveryByGuestCode(env, guestCode);
        if (!delivery?.id) return new Response(isAdmin ? 'Not found.' : 'Unauthorized.', { status: isAdmin ? 404 : 401 });
        const authorized = isAdmin || await verifyGuestSessionCookie(request, env, delivery);
        if (!authorized) return new Response('Unauthorized.', { status: 401 });
        allowedDeliveryId = delivery.id;
      } else {
        const slug = String(url.searchParams.get('slug') || '').trim();
        const resolved = await resolveAuthorizedPublicDelivery(request, env, slug, {
          jsonError: false,
          unauthMessage: 'Unauthorized.',
        });
        if (resolved.error) return resolved.error;
        allowedDeliveryId = resolved.delivery.id;
      }
    } else {
      if (!(await verifyAdminSessionCookie(request, env))) return new Response('Unauthorized.', { status: 401 });
    }

    const rows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id,delivery_id,r2_key&id=eq.${encodeURIComponent(id)}&limit=1`
    );
    const photo = Array.isArray(rows) ? rows[0] : rows;
    if (
      !photo?.r2_key
      || !String(photo.r2_key).startsWith('highlights/')
      || (allowedDeliveryId !== null && String(photo.delivery_id) !== String(allowedDeliveryId))
    ) {
      return new Response('Photo not found.', { status: 404 });
    }

    const obj = await bucket.get(photo.r2_key);
    if (!obj) return new Response('Photo not found in storage.', { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
        'Cache-Control': 'private, max-age=2592000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'"
      }
    });
  } catch (error) {
    return new Response(publicServerError('delivery-highlight-image', error, 'Could not load photo.'), { status: 500 });
  }
}

async function handleGuestGalleryGet(request, env) {
  const limited = enforceRateLimit(request, 'guest-gallery', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
  if (limited) return limited;
  try {
    const url = new URL(request.url);
    const code = cleanGuestCode(url.searchParams.get('code') || '');
    const hasVaultCookie = Boolean(getCookie(request, VAULT_SESSION_COOKIE));
    if (!code) {
      return hasVaultCookie
        ? json({ error: 'Unauthorized.' }, 401)
        : json({ error: 'This guest link is unavailable.' }, 404);
    }
    const delivery = await getDeliveryByGuestCode(env, code);
    if (!delivery?.id) {
      return hasVaultCookie
        ? json({ error: 'Unauthorized.' }, 401)
        : json({ error: 'This guest link is unavailable or has been disabled.' }, 404);
    }

    const isAdmin = await verifyAdminSessionCookie(request, env);
    if (!isAdmin) {
      await insertLog(env, request, delivery.id, 'guest_page_view');
    }
    const { cookie } = await createGuestSession(env, delivery.id, code);
    const payload = await guestDeliveryPayload(env, delivery, code);
    return json({ ok: true, ...payload }, 200, { 'Set-Cookie': cookie });
  } catch (error) {
    return json({ error: publicServerError('guest-gallery', error, 'Could not load guest gallery.') }, 500);
  }
}

async function handleAdminGuestShareUpdate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || body.deliveryId || '').trim();
    const regenerate = Boolean(body.regenerate);
    if (!id) return json({ error: 'Missing delivery id.' }, 400);

    const delivery = await getDeliveryById(env, id);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    let nextCode = cleanGuestCode(delivery.guest_code);
    let nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : Boolean(delivery.guest_enabled);

    if (regenerate) {
      nextCode = generateGuestCode();
      nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : true;
    } else if (nextEnabled && !nextCode) {
      nextCode = generateGuestCode();
    }

    await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        guest_code: nextCode || null,
        guest_enabled: nextEnabled
      })
    });

    return json({
      ok: true,
      guest_enabled: nextEnabled,
      guest_code: nextCode || '',
      guestPath: nextCode ? `/s/${nextCode}` : ''
    });
  } catch (error) {
    return json({ error: publicServerError('db-guest-share', error, 'Could not update family share link.') }, 500);
  }
}

async function handlePublicGuestShareUpdate(request, env) {
  const limited = enforceRateLimit(request, 'public-guest-share', { limit: 20, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json().catch(() => ({}));
    const slug = String(body.slug || '').trim();
    if (!slug) return json({ error: 'Missing delivery slug.' }, 400);

    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug);
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;

    const regenerate = Boolean(body.regenerate);
    let nextCode = cleanGuestCode(delivery.guest_code);
    let nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : true;

    if (regenerate) {
      nextCode = generateGuestCode();
      nextEnabled = typeof body.enabled === 'boolean' ? body.enabled : true;
    } else if (nextEnabled && !nextCode) {
      nextCode = generateGuestCode();
    }

    await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        guest_code: nextCode || null,
        guest_enabled: nextEnabled
      })
    });

    return json({
      ok: true,
      guestShare: nextEnabled && nextCode
        ? { enabled: true, code: nextCode, path: `/s/${nextCode}` }
        : { enabled: false, code: '', path: '' }
    });
  } catch (error) {
    return json({ error: publicServerError('public-guest-share', error, 'Could not update family share link.') }, 500);
  }
}

async function maybeAutoEnableClientVault(env, clientId) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) return null;

  const client = await getClientById(env, cleanId);
  if (!client?.id) return null;

  // Never override an already-provisioned vault (whether active or
  // intentionally disabled by the studio).
  if (Boolean(client.vault_enabled) || cleanVaultCode(client.vault_code)) {
    return null;
  }

  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=id,client_id,title&client_id=eq.${encodeURIComponent(client.id)}&limit=10`
  ).catch(() => []);
  const deliveries = Array.isArray(rows) ? rows : [];
  const clientDeliveryCount = deliveries.filter((row) => !isVendorScopedDelivery(row, client)).length;
  if (clientDeliveryCount < 2) return null;

  const nextCode = generateVaultCode();
  const nextPasscode = generateVaultPasscode(6);
  const nextPassHash = await encodeVaultPasscodeForStorage(env, nextPasscode);
  const nextVersion = clientVaultVersion(client);
  const nowIso = new Date().toISOString();

  await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(client.id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      vault_code: nextCode,
      vault_enabled: true,
      vault_passcode_hash: nextPassHash,
      vault_version: nextVersion,
      vault_updated_at: nowIso
    })
  });

  return {
    client_id: String(client.id),
    vault_enabled: true,
    vault_code: nextCode,
    vault_path: `/v/${nextCode}`,
    auto_enabled: true
  };
}

async function handleAdminClientVaultUpdate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const clientId = String(body.clientId || body.client_id || body.id || '').trim();
    const action = String(body.action || '').trim().toLowerCase();
    if (!clientId) return json({ error: 'Missing clientId.' }, 400);
    if (!['enable', 'disable', 'regenerate', 'reset_passcode'].includes(action)) {
      return json({ error: 'Invalid vault action.' }, 400);
    }

    const client = await getClientById(env, clientId);
    if (!client?.id) return json({ error: 'Client not found.' }, 404);

    let nextCode = cleanVaultCode(client.vault_code);
    let nextEnabled = Boolean(client.vault_enabled);
    let nextPassHash = String(client.vault_passcode_hash || '').trim();
    let nextVersion = clientVaultVersion(client);
    let generatedPasscode = '';

    if (action === 'enable') {
      if (!nextCode) nextCode = generateVaultCode();
      if (!nextPassHash) {
        generatedPasscode = generateVaultPasscode(6);
        nextPassHash = await encodeVaultPasscodeForStorage(env, generatedPasscode);
      }
      nextEnabled = true;
    } else if (action === 'disable') {
      nextEnabled = false;
    } else if (action === 'regenerate') {
      nextCode = generateVaultCode();
      nextVersion += 1;
      nextEnabled = true;
      if (!nextPassHash) {
        generatedPasscode = generateVaultPasscode(6);
        nextPassHash = await encodeVaultPasscodeForStorage(env, generatedPasscode);
      }
    } else if (action === 'reset_passcode') {
      const customRaw = typeof body.passcode === 'string' ? body.passcode.trim() : '';
      if (customRaw) {
        if (customRaw.length < 4) return json({ error: 'Passcode must be at least 4 characters.' }, 400);
        if (customRaw.length > 72) return json({ error: 'Passcode must be 72 characters or fewer.' }, 400);
        generatedPasscode = customRaw;
      } else {
        generatedPasscode = generateVaultPasscode(6);
      }
      nextPassHash = await encodeVaultPasscodeForStorage(env, generatedPasscode);
      nextVersion += 1;
      if (!nextCode) nextCode = generateVaultCode();
    }

    const nowIso = new Date().toISOString();
    await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(client.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        vault_code: nextCode || null,
        vault_enabled: nextEnabled,
        vault_passcode_hash: nextPassHash || null,
        vault_version: nextVersion,
        vault_updated_at: nowIso
      })
    });

    const visiblePasscode = generatedPasscode || (nextPassHash ? await decryptGalleryPasswordToken(env, nextPassHash) : '');

    return json({
      ok: true,
      vault: {
        client_id: String(client.id),
        vault_enabled: nextEnabled,
        vault_code: nextCode || '',
        has_passcode: Boolean(nextPassHash),
        vault_passcode: visiblePasscode,
        vault_version: nextVersion,
        vault_path: nextCode ? `/v/${nextCode}` : ''
      },
      ...(generatedPasscode ? { generatedPasscode } : {})
    });
  } catch (error) {
    return json({ error: publicServerError('db-client-vault', error, 'Could not update client vault.') }, 500);
  }
}

async function buildVaultSessionsPayload(env, client) {
  const [deliveries, clientInvoices] = await Promise.all([
    supabaseFetch(
      env,
      `/rest/v1/deliveries?select=id,client_id,title,client_name,folder_name,base_slug,short_code,event_date,event_key,delivery_done,created_at&client_id=eq.${encodeURIComponent(client.id)}&order=event_date.desc.nullslast,created_at.desc&limit=100`
    ).catch(() => []),
    supabaseFetch(
      env,
      `/rest/v1/invoices?select=id,invoice_data&client_id=eq.${encodeURIComponent(client.id)}&limit=200`
    ).catch(() => [])
  ]);

  const invById = new Map();
  const invByDeliveryId = new Map();
  for (const inv of (Array.isArray(clientInvoices) ? clientInvoices : [])) {
    const invId = String(inv?.id || '').trim();
    if (invId) invById.set(invId, inv);
    const data = inv?.invoice_data && typeof inv.invoice_data === 'object' ? inv.invoice_data : {};
    const did = String(data.delivery_id || '').trim();
    if (did && !invByDeliveryId.has(did)) invByDeliveryId.set(did, inv);
  }

  const list = (Array.isArray(deliveries) ? deliveries : []).filter((d) => {
    const did = String(d?.id || '').trim();
    const eventKey = String(d?.event_key || '').trim();
    const linkedInv = invByDeliveryId.get(did) || invById.get(eventKey) || null;
    return !isVendorScopedDelivery(d, client, linkedInv);
  });
  const deliveryIds = list.map((d) => String(d?.id || '').trim()).filter(Boolean);

  const coverByDelivery = new Map();
  if (deliveryIds.length) {
    const inList = deliveryIds.map((id) => encodeURIComponent(id)).join(',');
    const highlightRows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id,delivery_id,role,sort_order,focal_x,focal_y,created_at&delivery_id=in.(${inList})&order=sort_order.asc,created_at.asc`
    ).catch(() =>
      supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?select=id,delivery_id,role,sort_order,created_at&delivery_id=in.(${inList})&order=sort_order.asc,created_at.asc`
      ).catch(() => []),
    );
    for (const row of (Array.isArray(highlightRows) ? highlightRows : [])) {
      const did = String(row?.delivery_id || '').trim();
      if (!did) continue;
      const existing = coverByDelivery.get(did);
      if (!existing || (row.role === 'cover' && existing.role !== 'cover')) {
        coverByDelivery.set(did, row);
      }
    }
  }

  // Strictly read-only session cards: zero prices, zero invoices,
  // zero payment proofs, zero raw R2 keys, zero vendor deliveries.
  return list.map((d) => {
    const shortCode = explicitShortCode(d) || cleanShortCode(d.short_code) || '';
    const cover = coverByDelivery.get(String(d.id)) || null;
    return {
      id: String(d.id),
      folder: String(d.folder_name || d.base_slug || 'Photo Session').trim(),
      eventDate: String(d.event_date || '').trim(),
      galleryPath: shortCode ? `/${encodeURIComponent(shortCode)}` : '',
      status: d.delivery_done ? 'Delivered' : 'In Progress',
      coverImageUrl: cover?.id
        ? `/api/vault-highlight-image?deliveryId=${encodeURIComponent(d.id)}&id=${encodeURIComponent(cover.id)}`
        : '',
      coverFocalX: normalizeFocalPercent(cover?.focal_x),
      coverFocalY: normalizeFocalPercent(cover?.focal_y)
    };
  });
}

function formatVaultClientName(client = {}) {
  return [String(client?.title || '').trim(), String(client?.name || '').trim()]
    .filter(Boolean)
    .join(' ') || 'Client';
}

async function handleVaultGet(request, env) {
  const limited = enforceRateLimit(request, 'vault-read', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
  if (limited) return limited;
  try {
    const url = new URL(request.url);
    const code = cleanVaultCode(url.searchParams.get('code') || '');
    if (!code) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });

    const client = await getClientByVaultCode(env, code);
    if (!client?.id) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });

    const clientName = formatVaultClientName(client);
    const isAdmin = await verifyAdminSessionCookie(request, env);
    const session = isAdmin ? { valid: true } : await readVaultSessionCookie(request, env, client);
    if (!session.valid) {
      return json({ ok: true, locked: true, clientName }, 200, { 'Cache-Control': 'no-store' });
    }

    const sessions = await buildVaultSessionsPayload(env, client);
    return json({ ok: true, locked: false, clientName, sessions }, 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    return json({ error: publicServerError('vault-get', error, 'Could not load vault.') }, 500, { 'Cache-Control': 'no-store' });
  }
}

async function handleVaultUnlock(request, env) {
  const limited = enforceRateLimit(request, 'vault-unlock', { limit: 12, windowMs: 60 * 1000, blockMs: 15 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json().catch(() => ({}));
    const code = cleanVaultCode(body.code || '');
    const passcode = String(body.passcode || '').trim();
    if (!code) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });
    if (!passcode) return json({ error: 'Enter your vault passcode.' }, 400, { 'Cache-Control': 'no-store' });
    const targetLimited = enforceRateLimit(
      request,
      `vault-unlock-target:${code}`,
      { limit: 25, windowMs: 60 * 1000, blockMs: 15 * 60 * 1000 },
    );
    if (targetLimited) return targetLimited;

    const client = await getClientByVaultCode(env, code);
    if (!client?.id) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });

    const valid = await verifyVaultPasscode(client, passcode);
    if (!valid) return json({ error: 'Incorrect passcode.' }, 401, { 'Cache-Control': 'no-store' });

    const vaultSession = await createVaultSession(env, client.id, clientVaultVersion(client));
    const sessions = await buildVaultSessionsPayload(env, client);
    const clientName = formatVaultClientName(client);
    return json(
      { ok: true, locked: false, clientName, sessions, sessionExpiresAt: vaultSession.expiresAt },
      200,
      { 'Set-Cookie': vaultSession.cookie, 'Cache-Control': 'no-store' }
    );
  } catch (error) {
    return json({ error: publicServerError('vault-unlock', error, 'Could not unlock vault.') }, 500, { 'Cache-Control': 'no-store' });
  }
}

async function handleVaultPasswordChange(request, env) {
  const body = await request.json().catch(() => ({}));
  const code = cleanVaultCode(body.code || '');
  const currentPasscode = String(body.currentPasscode || '').trim();
  const newPasscode = String(body.newPasscode || '').trim();
  if (!code) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });

  const limited = enforceRateLimit(
    request,
    `vault-password-change:${code}`,
    { limit: 5, windowMs: 5 * 60 * 1000, blockMs: 15 * 60 * 1000 }
  );
  if (limited) return limited;

  if (!currentPasscode) return json({ error: 'Enter your current access key.' }, 400, { 'Cache-Control': 'no-store' });
  if (newPasscode.length < 6) return json({ error: 'New access key must be at least 6 characters.' }, 400, { 'Cache-Control': 'no-store' });
  if (newPasscode.length > 72) return json({ error: 'Use 72 characters or fewer.' }, 400, { 'Cache-Control': 'no-store' });
  if (newPasscode === currentPasscode) {
    return json({ error: 'New access key must be different from your current access key.' }, 400, { 'Cache-Control': 'no-store' });
  }

  try {
    const client = await getClientByVaultCode(env, code);
    if (!client?.id) return json({ error: 'Vault not found.' }, 404, { 'Cache-Control': 'no-store' });

    const isAdmin = await verifyAdminSessionCookie(request, env);
    const session = isAdmin ? { valid: true } : await readVaultSessionCookie(request, env, client);
    if (!session.valid) return json({ error: 'Unlock your vault first.' }, 401, { 'Cache-Control': 'no-store' });

    if (!(await verifyVaultPasscode(client, currentPasscode))) {
      return json({ error: 'Current access key is incorrect.' }, 401, { 'Cache-Control': 'no-store' });
    }

    // Store PBKDF2 hash only (omitting admin-readable encrypted marker) once the client sets their own private vault key.
    const nextHash = await hashVaultPasscode(newPasscode);
    const nextVersion = clientVaultVersion(client) + 1;
    await supabaseFetch(env, `/rest/v1/clients?id=eq.${encodeURIComponent(client.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        vault_passcode_hash: nextHash,
        vault_version: nextVersion,
        vault_updated_at: new Date().toISOString()
      })
    });

    const refreshed = await createVaultSession(env, client.id, nextVersion);
    return json(
      { ok: true, vaultVersion: nextVersion, sessionExpiresAt: refreshed.expiresAt },
      200,
      { 'Set-Cookie': refreshed.cookie, 'Cache-Control': 'no-store' }
    );
  } catch (error) {
    return json({ error: publicServerError('vault-password-change', error, 'Could not update access key.') }, 500, { 'Cache-Control': 'no-store' });
  }
}

async function handleVaultHighlightImageGet(request, env) {
  try {
    const bucket = requireProofingBucket(env);
    const url = new URL(request.url);
    const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
    const id = String(url.searchParams.get('id') || '').trim();
    if (!deliveryId || !id) return new Response('Missing deliveryId or id.', { status: 400 });

    const isAdmin = await verifyAdminSessionCookie(request, env);
    const session = isAdmin ? null : await readVaultSessionCookie(request, env);
    if (!isAdmin && !session?.valid) return new Response('Unauthorized.', { status: 401 });

    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return new Response('Photo not found.', { status: 404 });

    if (!isAdmin) {
      if (!delivery.client_id || String(delivery.client_id) !== String(session.clientId)) {
        return new Response('Unauthorized.', { status: 401 });
      }
      const client = await getClientById(env, session.clientId);
      if (!client?.id || !client.vault_enabled || clientVaultVersion(client) !== session.vaultVersion) {
        return new Response('Unauthorized.', { status: 401 });
      }
      const linkedInvoice = await findInvoiceForDelivery(env, delivery).catch(() => null);
      if (isVendorScopedDelivery(delivery, client, linkedInvoice)) {
        return new Response('Unauthorized.', { status: 401 });
      }
    }

    const rows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id,delivery_id,role,r2_key&id=eq.${encodeURIComponent(id)}&delivery_id=eq.${encodeURIComponent(delivery.id)}&limit=1`
    );
    const photo = Array.isArray(rows) ? rows[0] : rows;
    if (!photo?.r2_key || !String(photo.r2_key).startsWith('highlights/')) {
      return new Response('Photo not found.', { status: 404 });
    }

    const obj = await bucket.get(photo.r2_key);
    if (!obj) return new Response('Photo not found in storage.', { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
        'Cache-Control': 'private, max-age=2592000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'"
      }
    });
  } catch (error) {
    return new Response(publicServerError('vault-highlight-image', error, 'Could not load photo.'), { status: 500 });
  }
}

async function loadPrintPhotosForDelivery(env, deliveryId) {
  const rows = await supabaseFetch(
    env,
    `/rest/v1/print_photos?select=id,delivery_id,filename,r2_key,sort_order,selected,selected_at,created_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&order=sort_order.asc,filename.asc`
  );
  return Array.isArray(rows) ? rows : [];
}

function serializePrintPhoto(row, slug = '', isAdmin = false) {
  const imageUrl = isAdmin
    ? `/api/print-photo-image?id=${encodeURIComponent(row.id)}`
    : `/api/public-print-image?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(row.id)}`;
  return {
    id: String(row.id),
    filename: String(row.filename || ''),
    sort_order: Number(row.sort_order || 0),
    selected: !!row.selected,
    selected_at: row.selected_at || null,
    imageUrl
  };
}

async function handleAdminPrintPhotosGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
  if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);
  try {
    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);
    const photos = await loadPrintPhotosForDelivery(env, delivery.id);
    return json({
      ok: true,
      printLimit: delivery.print_limit ?? null,
      printSubmittedAt: delivery.print_submitted_at || null,
      photos: photos.map((row) => serializePrintPhoto(row, '', true))
    });
  } catch (error) {
    if (isSchemaError(error)) {
      return json({ ok: true, printLimit: null, printSubmittedAt: null, photos: [], migrationMissing: true });
    }
    return json({ error: publicServerError('print-photos', error, 'Could not load print photos.') }, 500);
  }
}

async function handleAdminPrintPhotoUpload(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const form = await request.formData();
    const deliveryId = String(form.get('deliveryId') || '').trim();
    const file = form.get('file');
    const filename = cleanPrintPhotoFilename(form.get('filename') || file?.name || 'photo.jpg');
    const sortOrder = Number(form.get('sortOrder') || 0) || 0;
    if (!deliveryId || !file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'Missing deliveryId or image file.' }, 400);
    }
    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    const existingPhotos = await loadPrintPhotosForDelivery(env, delivery.id);
    const normalizedTarget = filename.trim().toLowerCase();
    const duplicate = existingPhotos.find(
      (row) => String(row.filename || '').trim().toLowerCase() === normalizedTarget
    );
    if (duplicate) {
      return json({ ok: true, skipped: true, photo: serializePrintPhoto(duplicate, '', true) });
    }

    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) {
      return json({ error: 'Compressed photo must be under 5 MB.' }, 400);
    }
    const contentType = String(file.type || 'image/webp').toLowerCase();
    const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'webp';
    const r2Key = `deliveries/${delivery.id}/${crypto.randomUUID()}-${sanitizeR2KeySegment(filename)}.${ext}`;

    await bucket.put(r2Key, bytes, {
      httpMetadata: {
        contentType: ext === 'jpg' ? 'image/jpeg' : 'image/webp',
        cacheControl: 'private, max-age=2592000, immutable'
      }
    });

    try {
      const inserted = await supabaseFetch(env, '/rest/v1/print_photos', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          delivery_id: delivery.id,
          filename,
          r2_key: r2Key,
          sort_order: sortOrder
        })
      });
      const row = Array.isArray(inserted) ? inserted[0] : inserted;
      return json({ ok: true, photo: serializePrintPhoto(row, '', true) });
    } catch (dbErr) {
      await bucket.delete(r2Key).catch(() => {});
      throw dbErr;
    }
  } catch (error) {
    return json({ error: publicServerError('print-photo-upload', error, 'Could not upload photo.') }, 500);
  }
}

async function handleAdminPrintSettings(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);
    const delivery = await getDeliveryById(env, deliveryId);
    if (!delivery?.id) return json({ error: 'Delivery not found.' }, 404);

    if (body.clearPhotos) {
      await deleteDeliveryR2Prefix(env, delivery.id);
      await supabaseFetch(env, `/rest/v1/print_photos?delivery_id=eq.${encodeURIComponent(delivery.id)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' }
      });
      await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ print_submitted_at: null })
      });
      return json({ ok: true, cleared: true, printLimit: delivery.print_limit ?? null, printSubmittedAt: null });
    }

    const patch = {};
    if (body.printLimit !== undefined) {
      if (body.printLimit === null || body.printLimit === '') {
        patch.print_limit = null;
      } else {
        const limitNum = Number(body.printLimit);
        if (!Number.isInteger(limitNum) || limitNum < 1 || limitNum > 5000) {
          return json({ error: 'Print quota must be a whole number.' }, 400);
        }
        patch.print_limit = limitNum;
      }
    }
    if (body.reopen) {
      patch.print_submitted_at = null;
    }
    if (Object.keys(patch).length) {
      await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(patch)
      });
    }
    return json({
      ok: true,
      printLimit: patch.print_limit !== undefined ? patch.print_limit : (delivery.print_limit ?? null),
      printSubmittedAt: patch.print_submitted_at !== undefined ? patch.print_submitted_at : (delivery.print_submitted_at || null)
    });
  } catch (error) {
    return json({ error: publicServerError('print-settings', error, 'Could not update print settings.') }, 500);
  }
}

async function handlePrintPhotoImageGet(request, env, isPublic = false) {
  try {
    const bucket = requireProofingBucket(env);
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '').trim();
    if (!id) return new Response('Missing id.', { status: 400 });

    let allowedDeliveryId = null;
    if (isPublic) {
      const slug = String(url.searchParams.get('slug') || '').trim();
      const resolved = await resolveAuthorizedPublicDelivery(request, env, slug, {
        rateLimitScope: 'public-print-image',
        limit: 120,
        jsonError: false,
        unauthMessage: 'Unauthorized.',
      });
      if (resolved.error) return resolved.error;
      allowedDeliveryId = resolved.delivery.id;
    } else {
      if (!(await verifyAdminSessionCookie(request, env))) return new Response('Unauthorized.', { status: 401 });
    }

    const rows = await supabaseFetch(
      env,
      `/rest/v1/print_photos?select=id,delivery_id,r2_key&id=eq.${encodeURIComponent(id)}&limit=1`
    );
    const photo = Array.isArray(rows) ? rows[0] : rows;
    if (!photo?.r2_key || (allowedDeliveryId !== null && String(photo.delivery_id) !== String(allowedDeliveryId))) {
      return new Response('Photo not found.', { status: 404 });
    }

    const obj = await bucket.get(photo.r2_key);
    if (!obj) return new Response('Photo not found in storage.', { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
        'Cache-Control': 'private, max-age=2592000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'"
      }
    });
  } catch (error) {
    return new Response(publicServerError('print-photo-image', error, 'Could not load photo.'), { status: 500 });
  }
}

async function handlePublicPrintPhotosGet(request, env) {
  try {
    const url = new URL(request.url);
    const slug = String(url.searchParams.get('slug') || '').trim();
    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug, {
      rateLimitScope: 'public-print-photos',
      limit: 60,
    });
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;

    const photos = await loadPrintPhotosForDelivery(env, delivery.id);
    return json({
      ok: true,
      printLimit: delivery.print_limit ?? null,
      printSubmittedAt: delivery.print_submitted_at || null,
      photos: photos.map((row) => serializePrintPhoto(row, slug, false))
    });
  } catch (error) {
    if (isSchemaError(error)) {
      return json({ ok: true, printLimit: null, printSubmittedAt: null, photos: [] });
    }
    return json({ error: publicServerError('public-print-photos', error, 'Could not load print selection.') }, 500);
  }
}

async function handlePublicPrintToggle(request, env) {
  try {
    const body = await request.json().catch(() => ({}));
    const slug = String(body.slug || '').trim();
    const photoId = String(body.photoId || '').trim();
    const nextSelected = !!body.selected;
    if (!slug || !photoId) return json({ error: 'Missing slug or photoId.' }, 400);

    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug, {
      rateLimitScope: 'public-print-toggle',
      limit: 60,
    });
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;
    if (delivery.print_submitted_at) {
      return json({ error: 'Print selection has already been submitted.' }, 409);
    }

    const photos = await loadPrintPhotosForDelivery(env, delivery.id);
    const target = photos.find((row) => String(row.id) === photoId);
    if (!target) return json({ error: 'Photo not found.' }, 404);

    if (nextSelected && !target.selected && delivery.print_limit) {
      const currentCount = photos.filter((row) => row.selected).length;
      if (currentCount >= Number(delivery.print_limit)) {
        return json({ error: `You can select up to ${delivery.print_limit} photos.`, limitReached: true }, 409);
      }
    }

    const selectedAt = nextSelected ? new Date().toISOString() : null;
    await supabaseFetch(
      env,
      `/rest/v1/print_photos?id=eq.${encodeURIComponent(photoId)}&delivery_id=eq.${encodeURIComponent(delivery.id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ selected: nextSelected, selected_at: selectedAt })
      }
    );
    return json({ ok: true, photoId, selected: nextSelected, selected_at: selectedAt });
  } catch (error) {
    return json({ error: publicServerError('public-print-toggle', error, 'Could not save selection.') }, 500);
  }
}


function escapeTelegramHtml(value = '') {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatTelegramClientName(title = '', name = '') {
  const cleanTitle = String(title || '').trim();
  const cleanName = String(name || '').trim();
  if (!cleanName) return cleanTitle;
  return cleanTitle ? `${cleanTitle} ${cleanName}` : cleanName;
}

function scheduleBackgroundTask(ctx, promise) {
  const safePromise = Promise.resolve(promise).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(safePromise);
  }
  return safePromise;
}

async function sendTelegramNotification(env, text) {
  const token = String(env?.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(env?.TELEGRAM_CHAT_ID || '').trim();
  const message = String(text || '').trim();
  if (!token || !chatId || !message) return { ok: false, skipped: true };

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const encodedToken = token.split(':').map((part) => encodeURIComponent(part)).join(':');
    const response = await fetch(`https://api.telegram.org/bot${encodedToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller?.signal,
    });
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatPrintSubmitTelegramMessage({
  delivery = {},
  selectedCount = null,
  totalCount = null,
  origin = '',
} = {}) {
  const client = formatTelegramClientName(delivery.title, delivery.client_name) || 'Client';
  const folder = String(delivery.folder_name || '').trim();
  const limit = Number(delivery.print_limit);
  const hasLimit = Number.isFinite(limit) && limit > 0;
  const countParts = [];
  if (selectedCount !== null && Number.isFinite(Number(selectedCount))) {
    countParts.push(hasLimit ? `${selectedCount} / ${limit}` : String(selectedCount));
    if (totalCount !== null && Number.isFinite(Number(totalCount)) && Number(totalCount) > 0) {
      countParts.push(`(of ${totalCount} total)`);
    }
  } else if (hasLimit) {
    countParts.push(`Quota ${limit}`);
  }
  const code = String(delivery.short_code || delivery.slug || '').trim();
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const lines = [
    '🖼 <b>PRINT SELECTION SUBMITTED</b>',
    `<b>Client:</b> ${escapeTelegramHtml(client)}`,
  ];
  if (folder) lines.push(`<b>Folder:</b> ${escapeTelegramHtml(folder)}`);
  if (countParts.length) lines.push(`<b>Selected:</b> ${escapeTelegramHtml(countParts.join(' '))}`);
  if (cleanOrigin && code) lines.push(`<b>Gallery:</b> ${escapeTelegramHtml(`${cleanOrigin}/${code}`)}`);
  if (cleanOrigin) lines.push(`<b>Admin:</b> ${escapeTelegramHtml(`${cleanOrigin}/db`)}`);
  return lines.join('\n');
}

function formatPaymentProofTelegramMessage({
  delivery = {},
  invoice = {},
  fileCount = 1,
  paymentDate = '',
  paymentTime = '',
  origin = '',
} = {}) {
  const client = formatTelegramClientName(
    invoice.client_title || delivery.title,
    invoice.client_name || delivery.client_name,
  ) || 'Client';
  const folder = String(delivery.folder_name || '').trim();
  const files = Math.max(1, Math.round(Number(fileCount) || 1));
  const transferAt = [String(paymentDate || '').trim(), String(paymentTime || '').trim()]
    .filter(Boolean)
    .join(' ');
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const lines = [
    '💳 <b>PAYMENT PROOF UPLOADED</b>',
    `<b>Client:</b> ${escapeTelegramHtml(client)}`,
  ];
  if (folder) lines.push(`<b>Folder:</b> ${escapeTelegramHtml(folder)}`);
  lines.push(`<b>Files:</b> ${files} ${files === 1 ? 'image' : 'images'}`);
  if (transferAt) lines.push(`<b>Transfer Time:</b> ${escapeTelegramHtml(transferAt)}`);
  lines.push('<b>Status:</b> Pending Review');
  if (cleanOrigin) lines.push(`<b>Admin:</b> ${escapeTelegramHtml(`${cleanOrigin}/db`)}`);
  return lines.join('\n');
}

function formatExtraPhotosRequestTelegramMessage({
  delivery = {},
  selectedCount = null,
  origin = '',
} = {}) {
  const client = formatTelegramClientName(delivery.title, delivery.client_name) || 'Client';
  const folder = String(delivery.folder_name || '').trim();
  const limit = Number(delivery.print_limit);
  const hasLimit = Number.isFinite(limit) && limit > 0;
  const quotaParts = [];
  if (hasLimit) {
    quotaParts.push(`${limit} ${limit === 1 ? 'photo' : 'photos'}`);
  }
  if (selectedCount !== null && Number.isFinite(Number(selectedCount))) {
    quotaParts.push(`(${selectedCount} currently picked)`);
  }
  const code = String(delivery.short_code || delivery.slug || '').trim();
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const lines = [
    '📸 <b>EXTRA PHOTOS REQUESTED</b>',
    `<b>Client:</b> ${escapeTelegramHtml(client)}`,
  ];
  if (folder) lines.push(`<b>Folder:</b> ${escapeTelegramHtml(folder)}`);
  if (quotaParts.length) lines.push(`<b>Current Quota:</b> ${escapeTelegramHtml(quotaParts.join(' '))}`);
  if (cleanOrigin && code) lines.push(`<b>Gallery:</b> ${escapeTelegramHtml(`${cleanOrigin}/${code}`)}`);
  if (cleanOrigin) lines.push(`<b>Admin:</b> ${escapeTelegramHtml(`${cleanOrigin}/db`)}`);
  return lines.join('\n');
}

async function handlePublicPrintExtraRequest(request, env, ctx) {
  const limited = enforceRateLimit(request, 'print-extra-request', { limit: 10, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json().catch(() => ({}));
    const slug = String(body.slug || '').trim();
    if (!slug) return json({ error: 'Missing slug.' }, 400);
    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug);
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;

    const origin = new URL(request.url).origin;
    scheduleBackgroundTask(ctx, (async () => {
      const photos = await loadPrintPhotosForDelivery(env, delivery.id).catch(() => []);
      const selectedCount = Array.isArray(photos) ? photos.filter((row) => row?.selected).length : null;
      const message = formatExtraPhotosRequestTelegramMessage({
        delivery,
        selectedCount,
        origin,
      });
      await sendTelegramNotification(env, message);
    })());
    return json({ ok: true });
  } catch (error) {
    return json({ error: publicServerError('public-print-extra-request', error, 'Could not record extra photos request.') }, 500);
  }
}

async function handlePublicPrintSubmit(request, env, ctx) {
  try {
    const body = await request.json().catch(() => ({}));
    const slug = String(body.slug || '').trim();
    if (!slug) return json({ error: 'Missing slug.' }, 400);
    const resolved = await resolveAuthorizedPublicDelivery(request, env, slug, {
      rateLimitScope: 'public-print-submit',
      limit: 20,
    });
    if (resolved.error) return resolved.error;
    const { delivery } = resolved;

    const submittedAt = delivery.print_submitted_at || new Date().toISOString();
    if (!delivery.print_submitted_at) {
      await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(delivery.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ print_submitted_at: submittedAt })
      });
      const origin = new URL(request.url).origin;
      scheduleBackgroundTask(ctx, (async () => {
        const photos = await loadPrintPhotosForDelivery(env, delivery.id).catch(() => []);
        const selectedCount = Array.isArray(photos) ? photos.filter((row) => row?.selected).length : null;
        const totalCount = Array.isArray(photos) ? photos.length : null;
        const message = formatPrintSubmitTelegramMessage({
          delivery,
          selectedCount,
          totalCount,
          origin,
        });
        await sendTelegramNotification(env, message);
      })());
    }
    return json({ ok: true, printSubmittedAt: submittedAt });
  } catch (error) {
    return json({ error: publicServerError('public-print-submit', error, 'Could not submit selection.') }, 500);
  }
}

async function handlePublicInvoiceGet(request, env) {
  const url = new URL(request.url);
  const lookup = String(url.searchParams.get('slug') || url.searchParams.get('shortCode') || '').trim();
  if (!lookup) return json({ error: 'Missing delivery code.' }, 400);

  const resolved = await resolveAuthorizedPublicDelivery(request, env, lookup, {
    rateLimitScope: 'public-invoice',
    limit: 60,
  });
  if (resolved.error) return resolved.error;
  const { delivery } = resolved;

  const invoice = await findInvoiceForDelivery(env, delivery);
  if (!invoice?.id) return json({ error: 'Invoice not found for this delivery.' }, 404);
  return json({ ok: true, invoice });
}


function cleanPaymentProofDate(value = '') {
  const raw = String(value || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.getUTCFullYear() !== Number(match[1])
    || date.getUTCMonth() !== Number(match[2]) - 1
    || date.getUTCDate() !== Number(match[3])) return '';
  return raw;
}

function cleanPaymentProofTime(value = '') {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(String(value || '').trim());
  return match ? `${match[1]}:${match[2]}` : '';
}

function cleanPaymentProofTimezoneOffset(value) {
  if (value === '' || value === null || value === undefined) return null;
  const offset = Number(value);
  return Number.isInteger(offset) && offset >= -840 && offset <= 840 ? offset : null;
}

function authoritativeInvoicePayment(invoice = {}, previousInvoice = null) {
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const previousData = previousInvoice?.invoice_data && typeof previousInvoice.invoice_data === 'object'
    ? previousInvoice.invoice_data
    : {};
  const status = String(invoice.status || '').toLowerCase();
  let candidate = null;
  let linkedPaymentId = '';

  // Schema-v2 ledger: select the one newly confirmed payment when
  // unambiguous. Existing confirmed payment IDs remain untouched.
  if (Array.isArray(data.payments)) {
    const previousById = new Map((Array.isArray(previousData.payments) ? previousData.payments : [])
      .map((payment) => [String(payment?.id || ''), payment]));
    const confirmedPayments = data.payments.filter((payment) =>
      String(payment?.status || '').toLowerCase() === 'confirmed'
    );
    const changed = confirmedPayments.filter((payment) => {
      const id = String(payment?.id || '');
      const previous = id ? previousById.get(id) : null;
      if (!previous || String(previous?.status || '').toLowerCase() !== 'confirmed') return true;
      return String(previous.paidAtDate || '') !== String(payment.paidAtDate || '')
        || String(previous.paidAtTime || '') !== String(payment.paidAtTime || '')
        || Math.round(Number(previous.amount) || 0) !== Math.round(Number(payment.amount) || 0);
    });
    candidate = changed.length === 1
      ? changed[0]
      : (changed.length === 0 && confirmedPayments.length === 1 ? confirmedPayments[0] : null);
    linkedPaymentId = candidate ? String(candidate.id || '').trim() : '';
  } else if (status === 'paid') {
    const receipt = data.paidReceipt && typeof data.paidReceipt === 'object' ? data.paidReceipt : null;
    if (receipt && receipt.paid !== false) candidate = receipt;
    // Legacy paidReceipt is deliberately mapped to a stable canonical ID.
    linkedPaymentId = candidate ? 'paid-receipt' : '';
  } else if (status === 'deposit') {
    const payments = (Array.isArray(data.depositPayments) ? data.depositPayments : [])
      .filter((payment) => payment?.paid);
    const previousById = new Map((Array.isArray(previousData.depositPayments) ? previousData.depositPayments : [])
      .map((payment) => [String(payment?.id || ''), payment]));
    const changed = payments.filter((payment) => {
      const id = String(payment?.id || '');
      const previous = id ? previousById.get(id) : null;
      if (!previous || previous?.paid !== true) return true;
      return String(previous.paidAtDate || '') !== String(payment.paidAtDate || '')
        || String(previous.paidAtTime || '') !== String(payment.paidAtTime || '')
        || Math.round(Number(previous.amount) || 0) !== Math.round(Number(payment.amount) || 0);
    });
    candidate = changed.length === 1 ? changed[0] : (changed.length === 0 && payments.length === 1 ? payments[0] : null);
    linkedPaymentId = candidate ? String(candidate.id || '').trim() : '';
  }

  const paymentDate = cleanPaymentProofDate(candidate?.paidAtDate ?? candidate?.paid_at_date);
  return {
    paymentDate,
    paymentTime: paymentDate ? cleanPaymentProofTime(candidate?.paidAtTime ?? candidate?.paid_at_time) : '',
    linkedPaymentId
  };
}

async function confirmPendingPaymentProofsForInvoice(env, invoice = {}, previousInvoice = null) {
  const invoiceId = String(invoice?.id || '').trim();
  if (!invoiceId) return;
  const status = String(invoice?.status || '').toLowerCase();
  const paidAmount = Math.max(0, Math.round(Number(invoice?.paid_amount) || 0));
  if (status !== 'paid' && !(status === 'deposit' && paidAmount > 0)) return;
  const reviewedAt = new Date().toISOString();
  const authority = authoritativeInvoicePayment(invoice, previousInvoice);
  const richPatch = {
    status: 'confirmed',
    reviewed_at: reviewedAt,
    ...(authority.paymentDate ? {
      payment_date: authority.paymentDate,
      payment_time: authority.paymentTime || null
    } : {}),
    ...(authority.linkedPaymentId ? { linked_payment_id: authority.linkedPaymentId } : {})
  };
  const path = `/rest/v1/payment_proofs?invoice_id=eq.${encodeURIComponent(invoiceId)}&status=eq.pending`;
  try {
    await supabaseFetch(env, path, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(richPatch)
    });
  } catch (error) {
    if (!isSchemaError(error)) throw error;
    await supabaseFetch(env, path, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'confirmed', reviewed_at: reviewedAt })
    }).catch((fallbackError) => {
      if (!isSchemaError(fallbackError)) throw fallbackError;
    });
  }
}

const CLIENT_DELETABLE_PAYMENT_PROOF_STATUSES = new Set(['pending', 'rejected']);

function publicPaymentProofStatus(value = '') {
  return String(value || '').trim().toLowerCase() || 'pending';
}

function invoiceLocksPublicPaymentProofs(invoice = {}) {
  return String(invoice.status || '').trim().toLowerCase() === 'paid';
}

function invoiceHasActivePaymentRequest(invoice = {}) {
  const status = String(invoice.status || '').trim().toLowerCase();
  if (status === 'paid') return false;
  if (status !== 'deposit') return true;
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  return data.depositAskOpen !== false;
}

function paymentProofIsForCurrentAsk(proof = {}, invoice = {}) {
  const data = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const openedAt = Date.parse(String(data.depositAskOpenedAt || ''));
  if (!Number.isFinite(openedAt)) return true;
  const uploadedAt = Date.parse(String(proof.uploaded_at || ''));
  return Number.isFinite(uploadedAt) && uploadedAt >= openedAt;
}

function paymentProofBelongsToDeliveryInvoice(proof = {}, delivery = {}, invoice = {}) {
  const deliveryId = String(delivery.id || '').trim();
  const invoiceId = String(invoice.id || '').trim();
  if (!deliveryId || !invoiceId || invoiceRecordType(invoice) !== 'client') return false;
  if (invoiceDeliveryScore(invoice, delivery) < 70) return false;
  if (String(proof.invoice_id || '').trim() !== invoiceId) return false;
  if (String(proof.delivery_id || '').trim() !== deliveryId) return false;

  const proofClientId = String(proof.client_id || '').trim();
  const expectedClientIds = new Set([invoice.client_id, delivery.client_id]
    .map((value) => String(value || '').trim())
    .filter(Boolean));
  if (proofClientId && expectedClientIds.size && !expectedClientIds.has(proofClientId)) return false;

  const proofEventKey = String(proof.event_key || '').trim();
  const invoiceData = invoice.invoice_data && typeof invoice.invoice_data === 'object' ? invoice.invoice_data : {};
  const expectedEventKeys = new Set([invoice.event_key, invoiceData.event_key, delivery.event_key]
    .map((value) => String(value || '').trim())
    .filter(Boolean));
  if (proofEventKey && expectedEventKeys.size && !expectedEventKeys.has(proofEventKey)) return false;

  const proofEventDate = String(proof.event_date || '').slice(0, 10);
  const expectedEventDates = new Set([invoice.event_date, delivery.event_date]
    .map((value) => String(value || '').slice(0, 10))
    .filter(Boolean));
  if (proofEventDate && expectedEventDates.size && !expectedEventDates.has(proofEventDate)) return false;
  return true;
}

function sanitizePublicPaymentProof(proof = {}) {
  const status = publicPaymentProofStatus(proof.status);
  return {
    id: String(proof.id || ''),
    status,
    payment_date: String(proof.payment_date || proof.reported_payment_date || ''),
    payment_time: cleanPaymentProofTime(proof.payment_time || proof.reported_payment_time),
    payment_provisional: CLIENT_DELETABLE_PAYMENT_PROOF_STATUSES.has(status),
    uploaded_at: String(proof.uploaded_at || ''),
    reviewed_at: proof.reviewed_at ? String(proof.reviewed_at) : null
  };
}

async function authorizePublicPaymentProofRequest(request, env, lookup = '') {
  const resolved = await resolveAuthorizedPublicDelivery(request, env, lookup, {
    rateLimitScope: 'public-payment-proofs',
    limit: 60,
  });
  if (resolved.error) return { error: resolved.error };
  const { delivery } = resolved;

  const invoice = await findInvoiceForDelivery(env, delivery);
  if (!invoice?.id || invoiceRecordType(invoice) !== 'client' || invoiceDeliveryScore(invoice, delivery) < 70) {
    return { error: json({ error: 'Payment proof is unavailable for this delivery.' }, 404) };
  }
  return { delivery, invoice };
}

async function loadPublicPaymentProofRows(env, delivery, invoice) {
  const suffix = `&invoice_id=eq.${encodeURIComponent(invoice.id)}&delivery_id=eq.${encodeURIComponent(delivery.id)}&order=uploaded_at.asc`;
  // Keep this public read narrow: optional audit/link columns must not prevent
  // the payment timestamps from being returned to the delivery UI.
  const selects = [
    'id,invoice_id,delivery_id,status,reported_payment_date,reported_payment_time,payment_date,payment_time,uploaded_at,reviewed_at',
    'id,invoice_id,delivery_id,status,payment_date,payment_time,uploaded_at,reviewed_at',
    'id,invoice_id,delivery_id,status,reported_payment_date,reported_payment_time,uploaded_at,reviewed_at',
    'id,invoice_id,delivery_id,status,uploaded_at,reviewed_at'
  ];
  let rows;
  let loaded = false;
  let lastSchemaError = null;
  for (const fields of selects) {
    try {
      rows = await supabaseFetch(env, `/rest/v1/payment_proofs?select=${fields}${suffix}`);
      loaded = true;
      break;
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      lastSchemaError = error;
    }
  }
  if (!loaded) {
    if (lastSchemaError && isSchemaError(lastSchemaError)) {
      throw new Error('Payment proof table is missing or its required columns are unavailable. Check db-migration-part-12.sql.');
    }
  }
  return (Array.isArray(rows) ? rows : [])
    .filter((proof) => paymentProofBelongsToDeliveryInvoice(proof, delivery, invoice));
}

async function handlePublicPaymentProofsGet(request, env) {
  try {
    const url = new URL(request.url);
    const auth = await authorizePublicPaymentProofRequest(request, env, url.searchParams.get('slug') || '');
    if (auth.error) return auth.error;
    const proofs = await loadPublicPaymentProofRows(env, auth.delivery, auth.invoice);
    const invData = auth.invoice?.invoice_data && typeof auth.invoice.invoice_data === 'object' ? auth.invoice.invoice_data : {};
    const paidReceipt = invData.paidReceipt && typeof invData.paidReceipt === 'object' ? invData.paidReceipt : null;
    let cashPayment = null;
    if (
      String(auth.invoice?.status || '').toLowerCase() === 'paid'
      && paidReceipt
      && paidReceipt.paid !== false
      && String(paidReceipt.method || '').toLowerCase() === 'cash'
    ) {
      const grandTotal = Math.max(0, Math.round(Number(auth.invoice.grand_total || auth.invoice.total || auth.invoice.price || 0)));
      const deposits = Array.isArray(invData.depositPayments) ? invData.depositPayments : [];
      const paidDepSum = deposits
        .filter((d) => d && d.paid)
        .reduce((sum, d) => sum + Math.max(0, Math.round(Number(d.amount) || 0)), 0);
      const cashAmount = paidDepSum > 0 ? Math.max(0, grandTotal - paidDepSum) : grandTotal;
      cashPayment = {
        amount: cashAmount,
        payment_date: String(paidReceipt.paidAtDate || auth.invoice.invoice_date || '').slice(0, 10),
        payment_time: String(paidReceipt.paidAtTime || '').slice(0, 5),
        method: 'cash',
        status: 'confirmed'
      };
    }
    return json({
      ok: true,
      ask_open: invoiceHasActivePaymentRequest(auth.invoice),
      cash_payment: cashPayment,
      proofs: proofs.map((proof) => ({
        ...sanitizePublicPaymentProof(proof),
        current_request: paymentProofIsForCurrentAsk(proof, auth.invoice)
      })),
      locked: invoiceLocksPublicPaymentProofs(auth.invoice) || proofs.some((proof) =>
        paymentProofIsForCurrentAsk(proof, auth.invoice)
        && !CLIENT_DELETABLE_PAYMENT_PROOF_STATUSES.has(publicPaymentProofStatus(proof.status))
      )
    }, 200, { 'Cache-Control': 'private, no-store' });
  } catch (error) {
    return json({ error: publicServerError('public-payment-proofs', error, 'Could not load payment proofs.') }, 500);
  }
}

async function handlePublicPaymentProofImageGet(request, env) {
  try {
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '').trim();
    if (!id) return json({ error: 'Missing payment proof id.' }, 400);
    const auth = await authorizePublicPaymentProofRequest(request, env, url.searchParams.get('slug') || '');
    if (auth.error) return auth.error;

    const rows = await supabaseFetch(
      env,
      `/rest/v1/payment_proofs?select=id,invoice_id,delivery_id,client_id,event_key,event_date,image_path,mime_type,original_filename,status,uploaded_at,reviewed_at&id=eq.${encodeURIComponent(id)}&limit=1`
    );
    const proof = Array.isArray(rows) ? rows[0] : rows;
    if (!proof?.image_path || !paymentProofBelongsToDeliveryInvoice(proof, auth.delivery, auth.invoice)) {
      return json({ error: 'Payment proof not found.' }, 404);
    }

    const stored = await paymentProofStorageRequest(env, proof.image_path, { method: 'GET' });
    return new Response(stored.body, {
      status: 200,
      headers: {
        'Content-Type': proof.mime_type || stored.headers.get('Content-Type') || 'image/jpeg',
        'Content-Disposition': `inline; filename="${String(proof.original_filename || 'payment-proof.jpg').replace(/["\\\r\n;]+/g, '')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'"
      }
    });
  } catch (error) {
    return json({ error: publicServerError('public-payment-proof-image', error, 'Could not load payment proof.') }, 500);
  }
}

async function handlePublicPaymentProofDelete(request, env) {
  const limited = enforceRateLimit(request, 'payment-proof-write', { limit: 10, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (limited) return limited;
  try {
    const body = await request.json().catch(() => ({}));
    const proofId = String(body.proofId || '').trim();
    if (!proofId) return json({ error: 'Missing payment proof id.' }, 400);
    const auth = await authorizePublicPaymentProofRequest(request, env, body.slug || '');
    if (auth.error) return auth.error;
    if (invoiceLocksPublicPaymentProofs(auth.invoice)) {
      return json({ error: 'Confirmed payment proofs are read-only.' }, 409);
    }

    const allProofs = await supabaseFetch(
      env,
      `/rest/v1/payment_proofs?select=*&invoice_id=eq.${encodeURIComponent(auth.invoice.id)}&delivery_id=eq.${encodeURIComponent(auth.delivery.id)}&order=uploaded_at.asc`
    );
    const ownedProofs = (Array.isArray(allProofs) ? allProofs : [])
      .filter((proof) => paymentProofBelongsToDeliveryInvoice(proof, auth.delivery, auth.invoice));
    const proof = ownedProofs.find((row) => String(row.id || '') === proofId);
    if (!proof?.image_path) return json({ error: 'Payment proof not found.' }, 404);
    const status = publicPaymentProofStatus(proof.status);
    if (!CLIENT_DELETABLE_PAYMENT_PROOF_STATUSES.has(status)) {
      return json({ error: 'This payment proof cannot be deleted.' }, 409);
    }

    // Delete the private object first. If the following conditional row
    // deletion fails, surface the failure instead of claiming success.
    await paymentProofStorageRequest(env, proof.image_path, { method: 'DELETE' });
    const deleted = await supabaseFetch(
      env,
      `/rest/v1/payment_proofs?id=eq.${encodeURIComponent(proof.id)}&invoice_id=eq.${encodeURIComponent(auth.invoice.id)}&delivery_id=eq.${encodeURIComponent(auth.delivery.id)}&status=eq.${encodeURIComponent(status)}`,
      { method: 'DELETE', headers: { Prefer: 'return=representation' } }
    );
    if (!Array.isArray(deleted) || deleted.length !== 1) {
      return json({ error: 'The proof image was removed, but its record could not be deleted. Please contact support.' }, 500);
    }
    return json({ ok: true, deletedId: String(proof.id) });
  } catch (error) {
    return json({ error: publicServerError('public-payment-proof-delete', error, 'Could not delete payment proof.') }, 500);
  }
}

async function handlePaymentProofSubmit(request, env, ctx) {
  const limited = enforceRateLimit(request, 'payment-proof-write', { limit: 10, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (limited) return limited;
  const uploadedPaths = [];
  try {
    const body = await request.json().catch(() => ({}));
    const images = cleanPublicProofImages(body.images);
    const paymentDateRaw = String(body.paymentDate || body.payment_date || '').trim();
    const paymentTimeRaw = String(body.paymentTime || body.payment_time || '').trim();
    const paymentDate = cleanPaymentProofDate(paymentDateRaw);
    const paymentTime = cleanPaymentProofTime(paymentTimeRaw);
    const timezoneOffset = cleanPaymentProofTimezoneOffset(
      body.paymentTimezoneOffsetMinutes ?? body.payment_timezone_offset_minutes
    );
    if (paymentDateRaw && !paymentDate) return json({ error: 'Payment date is invalid.' }, 400);
    if (paymentTimeRaw && !paymentTime) return json({ error: 'Payment time is invalid.' }, 400);
    if (paymentTime && !paymentDate) return json({ error: 'Payment date is required when payment time is provided.' }, 400);
    if ((body.paymentTimezoneOffsetMinutes ?? body.payment_timezone_offset_minutes) != null && timezoneOffset == null) {
      return json({ error: 'Payment timezone offset is invalid.' }, 400);
    }
    const auth = await authorizePublicPaymentProofRequest(request, env, body.slug || body.shortCode || '');
    if (auth.error) return auth.error;
    const { delivery, invoice } = auth;
    if (!invoiceHasActivePaymentRequest(invoice)) {
      return json({ error: 'There is no active payment request.' }, 409);
    }
    const existingProofs = await loadPublicPaymentProofRows(env, delivery, invoice);
    if (invoiceLocksPublicPaymentProofs(invoice)) {
      return json({ error: 'Payment is already confirmed.' }, 409);
    }
    const currentAskProofs = existingProofs.filter((proof) => paymentProofIsForCurrentAsk(proof, invoice));
    if (currentAskProofs.some((proof) => publicPaymentProofStatus(proof.status) === 'pending')) {
      return json({ error: 'A payment proof is already pending review.' }, 409);
    }
    if (currentAskProofs.some((proof) => !CLIENT_DELETABLE_PAYMENT_PROOF_STATUSES.has(publicPaymentProofStatus(proof.status)))) {
      return json({ error: 'Payment proof has already been processed and is read-only.' }, 409);
    }

    const uploadedAt = new Date().toISOString();
    const proofRows = [];
    for (let index = 0; index < images.length; index += 1) {
      const parsed = parsePaymentProofDataUrl(images[index]);
      const proofId = crypto.randomUUID();
      const imagePath = `${invoice.id}/${proofId}.${parsed.extension}`;
      await paymentProofStorageRequest(env, imagePath, {
        method: 'POST',
        headers: {
          'Content-Type': parsed.mimeType,
          'x-upsert': 'false'
        },
        body: parsed.bytes
      });
      uploadedPaths.push(imagePath);
      proofRows.push({
        id: proofId,
        invoice_id: invoice.id,
        delivery_id: delivery.id,
        client_id: invoice.client_id || delivery.client_id || null,
        event_key: invoice.event_key || delivery.event_key || '',
        event_date: invoice.event_date || delivery.event_date || '',
        image_path: imagePath,
        original_filename: `payment-proof-${index + 1}.${parsed.extension}`,
        mime_type: parsed.mimeType,
        status: 'pending',
        reported_payment_date: paymentDate || null,
        reported_payment_time: paymentDate && paymentTime ? paymentTime : null,
        reported_timezone_offset_minutes: paymentDate ? timezoneOffset : null,
        payment_date: paymentDate || null,
        payment_time: paymentDate && paymentTime ? paymentTime : null,
        uploaded_at: uploadedAt
      });
    }

    let saved;
    // Retry schema mismatches in descending order of information preserved.
    // A missing optional timestamp column must not erase every other timestamp.
    const insertVariants = [
      [],
      ['reported_timezone_offset_minutes'],
      ['reported_timezone_offset_minutes', 'reported_payment_date', 'reported_payment_time'],
      ['reported_timezone_offset_minutes', 'payment_date', 'payment_time']
    ];
    let lastSchemaError = null;
    let inserted = false;
    for (const omittedFields of insertVariants) {
      const payload = omittedFields.length
        ? proofRows.map((proof) => Object.fromEntries(
          Object.entries(proof).filter(([key]) => !omittedFields.includes(key))
        ))
        : proofRows;
      try {
        saved = await supabaseFetch(env, '/rest/v1/payment_proofs', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(payload)
        });
        inserted = true;
        break;
      } catch (error) {
        if (!isSchemaError(error)) throw error;
        lastSchemaError = error;
      }
    }
    if (!inserted) throw lastSchemaError || new Error('Could not save payment proof.');
    const safeSaved = (Array.isArray(saved) ? saved : [saved].filter(Boolean))
      .filter((proof) => paymentProofBelongsToDeliveryInvoice(proof, delivery, invoice))
      .map(sanitizePublicPaymentProof);
    const origin = new URL(request.url).origin;
    scheduleBackgroundTask(ctx, sendTelegramNotification(
      env,
      formatPaymentProofTelegramMessage({
        delivery,
        invoice,
        fileCount: safeSaved.length || proofRows.length,
        paymentDate,
        paymentTime,
        origin,
      })
    ));
    return json({ ok: true, proofs: safeSaved });
  } catch (error) {
    await Promise.allSettled(uploadedPaths.map((path) => paymentProofStorageRequest(env, path, { method: 'DELETE' })));
    if (error?.expose === true) {
      return json({ error: error.message || 'Invalid payment proof.' }, Number(error.status) || 400);
    }
    return json({ error: publicServerError('payment-proof-submit', error, 'Could not upload payment proof.') }, 500);
  }
}

async function handlePaymentProofReview(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401, {}, request);

  const invoiceId = String(body.invoiceId || body.invoice_id || '').trim();
  const proofId = String(body.proofId || body.proof_id || '').trim();
  const rawProofIds = Array.isArray(body.proofIds) ? body.proofIds : (proofId ? [proofId] : []);
  const requestedProofIds = [...new Set(rawProofIds.map((id) => String(id || '').trim()).filter(Boolean))];
  const action = String(body.action || '').trim().toLowerCase();
  if (!invoiceId) return json({ error: 'Missing invoice id.' }, 400, {}, request);
  if (!['confirm', 'reject', 'reopen_request', 'close_request'].includes(action)) {
    return json({ error: 'Invalid review action.' }, 400, {}, request);
  }

  const invRows = await supabaseFetch(
    env,
    `/rest/v1/invoices?select=*&id=eq.${encodeURIComponent(invoiceId)}&limit=1`
  );
  const invoice = Array.isArray(invRows) ? invRows[0] : invRows;
  if (!invoice?.id) return json({ error: 'Invoice not found.' }, 404, {}, request);

  const existingData = (invoice.invoice_data && typeof invoice.invoice_data === 'object')
    ? { ...invoice.invoice_data }
    : {};
  const grandTotal = Math.max(
    0,
    Math.round(Number(invoice.grand_total || invoice.total || invoice.price) || 0)
  );
  const expectedUpdatedAt = String(invoice.updated_at || '').trim();
  const invoiceOptimisticPath = expectedUpdatedAt
    ? `/rest/v1/invoices?id=eq.${encodeURIComponent(invoiceId)}&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`
    : `/rest/v1/invoices?id=eq.${encodeURIComponent(invoiceId)}`;

  if (action === 'reopen_request') {
    const depositPayments = Array.isArray(existingData.depositPayments) ? existingData.depositPayments : [];
    const paidFromArray = depositPayments
      .filter((p) => p?.paid)
      .reduce((sum, p) => sum + Math.max(0, Math.round(Number(p.amount) || 0)), 0);
    const paidSoFar = paidFromArray > 0
      ? paidFromArray
      : Math.max(0, Math.round(Number(invoice.paid_amount) || 0));
    const remainingBalance = grandTotal > 0 ? Math.max(0, grandTotal - paidSoFar) : 0;

    const nextData = {
      ...existingData,
      depositAskOpen: true,
      depositAskOpenedAt: new Date().toISOString(),
    };
    const nextStatus = String(invoice.status || '').toLowerCase() === 'paid' ? 'deposit' : (invoice.status || 'deposit');
    const patchPayload = {
      status: nextStatus,
      invoice_data: nextData,
    };
    if (paidSoFar > 0 && remainingBalance > 0) {
      nextData.depositMode = 'custom';
      nextData.depositCustomAmount = String(remainingBalance);
      patchPayload.deposit_amount = remainingBalance;
    }
    const patchedInvRows = await supabaseFetch(
      env,
      invoiceOptimisticPath,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(patchPayload),
      }
    );
    const updatedList = Array.isArray(patchedInvRows) ? patchedInvRows : [patchedInvRows].filter(Boolean);
    if (!updatedList.length && expectedUpdatedAt) {
      return json({ error: 'Invoice was updated by another request. Please refresh and try again.' }, 409, {}, request);
    }
    return json({ ok: true, invoice: updatedList[0] || { ...invoice, ...patchPayload } }, 200, {}, request);
  }

  if (action === 'close_request') {
    const nextData = {
      ...existingData,
      depositAskOpen: false,
    };
    const patchedInvRows = await supabaseFetch(
      env,
      invoiceOptimisticPath,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          invoice_data: nextData,
        }),
      }
    );
    const updatedList = Array.isArray(patchedInvRows) ? patchedInvRows : [patchedInvRows].filter(Boolean);
    if (!updatedList.length && expectedUpdatedAt) {
      return json({ error: 'Invoice was updated by another request. Please refresh and try again.' }, 409, {}, request);
    }
    return json({ ok: true, invoice: updatedList[0] || { ...invoice, invoice_data: nextData } }, 200, {}, request);
  }

  const primaryProofId = proofId || requestedProofIds[0] || '';
  if (!primaryProofId) return json({ error: 'Missing payment proof id.' }, 400, {}, request);

  const allInvoiceProofs = await supabaseFetch(
    env,
    `/rest/v1/payment_proofs?select=*&invoice_id=eq.${encodeURIComponent(invoiceId)}&order=uploaded_at.asc`
  ).then((rows) => (Array.isArray(rows) ? rows : []));

  const proof = allInvoiceProofs.find((p) => String(p?.id || '') === primaryProofId);
  if (!proof?.id) return json({ error: 'Payment proof not found.' }, 404, {}, request);

  const targetUploadedAt = String(proof.uploaded_at || '').trim();
  const batchProofs = allInvoiceProofs.filter((p) => {
    const pid = String(p?.id || '');
    if (!pid) return false;
    if (requestedProofIds.includes(pid)) return true;
    if (targetUploadedAt && String(p?.uploaded_at || '').trim() === targetUploadedAt) return true;
    return false;
  });
  const batchProofIds = batchProofs.map((p) => String(p.id));
  const batchFilter = `invoice_id=eq.${encodeURIComponent(invoiceId)}&id=in.(${inFilter(batchProofIds)})`;

  const reviewedAt = new Date().toISOString();

  if (action === 'reject') {
    let updatedInvoice = invoice;
    if (String(invoice.status || '').toLowerCase() === 'deposit' && existingData.depositAskOpen === false) {
      const nextData = { ...existingData, depositAskOpen: true };
      const iRows = await supabaseFetch(
        env,
        invoiceOptimisticPath,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ invoice_data: nextData }),
        }
      );
      const updatedList = Array.isArray(iRows) ? iRows : [iRows].filter(Boolean);
      if (!updatedList.length && expectedUpdatedAt) {
        return json({ error: 'Invoice was updated by another request. Please refresh and try again.' }, 409, {}, request);
      }
      updatedInvoice = updatedList[0] || { ...invoice, invoice_data: nextData };
    }

    let patchedProofs = [];
    try {
      const pRows = await supabaseFetch(
        env,
        `/rest/v1/payment_proofs?${batchFilter}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ status: 'rejected', reviewed_at: reviewedAt }),
        }
      );
      patchedProofs = Array.isArray(pRows) ? pRows : [pRows].filter(Boolean);
    } catch (error) {
      if (!isSchemaError(error)) throw error;
    }

    const fallbackProofs = batchProofs.map((p) => ({ ...p, status: 'rejected', reviewed_at: reviewedAt }));
    return json({
      ok: true,
      invoice: updatedInvoice,
      proof: patchedProofs[0] || fallbackProofs[0],
      proofs: patchedProofs.length ? patchedProofs : fallbackProofs,
    }, 200, {}, request);
  }

  // action === 'confirm' — strict server-side accounting validation
  const amount = Math.max(0, Math.round(Number(body.amount) || 0));
  if (amount <= 0) return json({ error: 'Transfer amount must be greater than zero.' }, 400, {}, request);

  const wibNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const fallbackDate = wibNow.toISOString().slice(0, 10);
  const fallbackTime = wibNow.toISOString().slice(11, 16);
  const paymentDate = cleanPaymentProofDate(body.paymentDate || proof.payment_date || proof.reported_payment_date) || fallbackDate;
  const paymentTime = cleanPaymentProofTime(body.paymentTime || proof.payment_time || proof.reported_payment_time) || fallbackTime;

  let depositPayments = Array.isArray(existingData.depositPayments)
    ? existingData.depositPayments.map((item) => ({ ...item }))
    : [];

  if (
    !depositPayments.length
    && String(invoice.status || '').toLowerCase() === 'deposit'
    && Math.round(Number(invoice.paid_amount) || 0) > 0
  ) {
    depositPayments.push({
      id: crypto.randomUUID(),
      paid: true,
      paidAtDate: cleanPaymentProofDate(invoice.invoice_date) || fallbackDate,
      paidAtTime: '',
      amount: Math.max(0, Math.round(Number(invoice.paid_amount) || 0)),
    });
  }

  const existingLinkedId = batchProofs
    .map((p) => String(p?.linked_payment_id || '').trim())
    .find(Boolean) || '';

  const paidDepositsBefore = depositPayments
    .filter((p) => p?.paid && (!existingLinkedId || String(p.id || '') !== existingLinkedId))
    .reduce((sum, p) => sum + Math.max(0, Math.round(Number(p.amount) || 0)), 0);

  const remainingBalance = grandTotal > 0 ? Math.max(0, grandTotal - paidDepositsBefore) : 0;

  if (grandTotal > 0 && amount > remainingBalance) {
    return json({
      error: `Transfer amount (${amount}) exceeds the remaining balance due (${remainingBalance}). Please verify the amount.`,
    }, 400, {}, request);
  }

  const requestedMode = String(body.mode || '').trim().toLowerCase();
  if (requestedMode === 'paid' && grandTotal > 0 && (paidDepositsBefore + amount < grandTotal)) {
    return json({
      error: `Cannot mark Full Paid: transfer amount (${amount}) is less than the remaining balance due (${remainingBalance}).`,
    }, 400, {}, request);
  }

  const isFullSettlement = grandTotal > 0
    ? (paidDepositsBefore + amount === grandTotal)
    : (requestedMode === 'paid');

  let nextStatus = 'deposit';
  let nextPaidAmount = 0;
  let nextBalanceDue = 0;
  let linkedPaymentId = existingLinkedId || '';
  const nextData = { ...existingData };

  if (isFullSettlement) {
    nextStatus = 'paid';
    if (existingLinkedId && existingLinkedId !== 'paid-receipt') {
      depositPayments = depositPayments.filter((p) => String(p?.id || '') !== existingLinkedId);
    }
    nextData.depositPayments = depositPayments;
    nextData.depositAskOpen = false;
    nextData.paidReceipt = {
      paid: true,
      paidAtDate: paymentDate,
      paidAtTime: paymentTime,
      amount: grandTotal || (paidDepositsBefore + amount),
    };
    nextPaidAmount = grandTotal || (paidDepositsBefore + amount);
    nextBalanceDue = 0;
    linkedPaymentId = 'paid-receipt';
  } else {
    nextStatus = 'deposit';
    if (existingLinkedId && existingLinkedId !== 'paid-receipt' && depositPayments.some((p) => String(p?.id || '') === existingLinkedId)) {
      depositPayments = depositPayments.map((p) =>
        String(p?.id || '') === existingLinkedId
          ? { ...p, paid: true, paidAtDate: paymentDate, paidAtTime: paymentTime, amount }
          : p
      );
    } else {
      linkedPaymentId = crypto.randomUUID();
      depositPayments.push({
        id: linkedPaymentId,
        paid: true,
        paidAtDate: paymentDate,
        paidAtTime: paymentTime,
        amount,
      });
    }
    nextData.depositPayments = depositPayments;
    nextData.depositAskOpen = false;
    nextData.requestBalanceDue = true;
    nextPaidAmount = depositPayments
      .filter((p) => p?.paid)
      .reduce((sum, p) => sum + Math.max(0, Math.round(Number(p.amount) || 0)), 0);
    nextBalanceDue = Math.max(0, grandTotal - nextPaidAmount);
  }

  // Step 1: Update the invoice FIRST with optimistic concurrency lock (updated_at).
  // If another concurrent request already modified the invoice, abort with 409 Conflict
  // before touching payment_proofs.
  const patchedInvRows = await supabaseFetch(
    env,
    invoiceOptimisticPath,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        status: nextStatus,
        paid_amount: nextPaidAmount,
        balance_due: nextBalanceDue,
        invoice_data: nextData,
      }),
    }
  );
  const updatedInvList = Array.isArray(patchedInvRows) ? patchedInvRows : [patchedInvRows].filter(Boolean);
  if (!updatedInvList.length && expectedUpdatedAt) {
    return json({ error: 'Invoice was modified by another request. Please refresh and try again.' }, 409, {}, request);
  }
  const updatedInvoice = updatedInvList[0] || {
    ...invoice,
    status: nextStatus,
    paid_amount: nextPaidAmount,
    balance_due: nextBalanceDue,
    invoice_data: nextData,
  };

  // Step 2: Update the payment_proofs batch. If this fails for a non-schema reason,
  // compensate by restoring the invoice to its previous snapshot so both tables stay in sync.
  const richProofPatch = {
    status: 'confirmed',
    reviewed_at: reviewedAt,
    payment_date: paymentDate,
    payment_time: paymentTime || null,
    linked_payment_id: linkedPaymentId || null,
  };
  let patchedProofs = [];
  try {
    try {
      const pRows = await supabaseFetch(
        env,
        `/rest/v1/payment_proofs?${batchFilter}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(richProofPatch),
        }
      );
      patchedProofs = Array.isArray(pRows) ? pRows : [pRows].filter(Boolean);
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      const pRows = await supabaseFetch(
        env,
        `/rest/v1/payment_proofs?${batchFilter}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ status: 'confirmed', reviewed_at: reviewedAt }),
        }
      );
      patchedProofs = Array.isArray(pRows) ? pRows : [pRows].filter(Boolean);
    }
  } catch (proofError) {
    await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(invoiceId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        status: invoice.status,
        paid_amount: invoice.paid_amount,
        balance_due: invoice.balance_due,
        invoice_data: existingData,
      }),
    }).catch(() => {});
    throw proofError;
  }

  const fallbackProofs = batchProofs.map((p) => ({ ...p, ...richProofPatch }));
  return json({
    ok: true,
    invoice: updatedInvoice,
    proof: patchedProofs[0] || fallbackProofs[0],
    proofs: patchedProofs.length ? patchedProofs : fallbackProofs,
  }, 200, {}, request);
}

async function handlePaymentProofImageGet(request, env) {
  const url = new URL(request.url);
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const id = String(url.searchParams.get('id') || '').trim();
  if (!id) return json({ error: 'Missing payment proof id.' }, 400);

  const rows = await supabaseFetch(
    env,
    `/rest/v1/payment_proofs?select=id,image_path,mime_type,original_filename&id=eq.${encodeURIComponent(id)}&limit=1`
  );
  const proof = Array.isArray(rows) ? rows[0] : rows;
  if (!proof?.image_path) return json({ error: 'Payment proof not found.' }, 404);

  const stored = await paymentProofStorageRequest(env, proof.image_path, { method: 'GET' });
  return new Response(stored.body, {
    status: 200,
    headers: {
      'Content-Type': proof.mime_type || stored.headers.get('Content-Type') || 'image/jpeg',
      'Content-Disposition': `inline; filename="${String(proof.original_filename || 'payment-proof.jpg').replace(/[\"\\]/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'"
    }
  });
}

async function handleInvoiceDelete(request, env) {
  const body = await request.json();
  const password = String(body.password || '').trim();
  const id = String(body.id || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!id) return json({ error: 'Missing invoice id.' }, 400);

  const proofs = await supabaseFetch(
    env,
    `/rest/v1/payment_proofs?select=image_path&invoice_id=eq.${encodeURIComponent(id)}`
  ).catch((error) => isSchemaError(error) ? [] : Promise.reject(error));
  await Promise.allSettled((Array.isArray(proofs) ? proofs : [])
    .map((proof) => String(proof?.image_path || '').trim())
    .filter(Boolean)
    .map((path) => paymentProofStorageRequest(env, path, { method: 'DELETE' })));

  await supabaseFetch(env, `/rest/v1/invoices?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  });
  return json({ ok: true });
}

// ── Invoice packages (item catalogue) ──────────────────────────────
// Powers the /inv autocomplete: 5 hardcoded defaults plus any custom
// packages saved from the invoice generator. Schema lives in
// db-migration-part-5.sql.

const DEFAULT_INVOICE_PACKAGES = [
  { id: 'school-basic',         name: 'School without Magician', price: 800000,  note: 'school celebration without magician',           is_default: true },
  { id: 'school-magician',      name: 'School with Magician',    price: 1000000, note: 'school celebration with magician',              is_default: true },
  { id: 'studio-special',       name: 'Studio Special',          price: 800000,  note: 'up to 1 hour',                                  is_default: true },
  { id: 'intimate-party',       name: 'Intimate Party',          price: 1300000, note: 'up to 2 hours, suitable for family celebration', is_default: true },
  { id: 'birthday-celebration', name: 'Birthday Celebration',    price: 1650000, note: 'up to 3.5 hours, suitable for Birthday Celebration', is_default: true }
];

function normalizeInvoicePackagePayload(raw = {}) {
  const cleanInt = (v, fallback = 0) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    name: String(raw.name || '').trim().slice(0, 160),
    price: cleanInt(raw.price, 0),
    note: String(raw.note || '').trim().slice(0, 400)
  };
}

async function handlePackagesGet(request, env) {
  if (!(await verifyAdminRequest(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const rows = await supabaseFetch(
      env,
      '/rest/v1/invoice_packages?select=*&order=is_default.desc,name.asc'
    );
    const packages = Array.isArray(rows) ? rows : [];
    return json({ ok: true, packages });
  } catch (error) {
    // Keep the hardcoded defaults available when the optional package
    // catalogue table has not been created yet.
    if (isSchemaError(error)) {
      return json({ ok: true, packages: DEFAULT_INVOICE_PACKAGES, fallback: true });
    }
    throw error;
  }
}

async function handlePackageSave(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);

  const incoming = body.package || body;
  const payload = normalizeInvoicePackagePayload(incoming);
  if (!payload.name) return json({ error: 'Package name is required.' }, 400);
  if (!payload.price) return json({ error: 'Package price is required.' }, 400);

  const id = String(incoming.id || '').trim();

  // If the row exists and is flagged as default, preserve that flag on update
  // so we never accidentally lose a default's protection.
  let existing = null;
  if (id) {
    existing = await supabaseFetch(
      env,
      `/rest/v1/invoice_packages?select=*&id=eq.${encodeURIComponent(id)}&limit=1`
    )
      .then((rows) => Array.isArray(rows) ? rows[0] : rows)
      .catch(() => null);
  }

  if (id && existing) {
    const rows = await supabaseFetch(
      env,
      `/rest/v1/invoice_packages?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload)
      }
    );
    const saved = Array.isArray(rows) ? rows[0] : rows;
    return json({ ok: true, package: saved });
  }

  const rows = await supabaseFetch(env, '/rest/v1/invoice_packages', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ ...payload, is_default: false })
  });
  const saved = Array.isArray(rows) ? rows[0] : rows;
  return json({ ok: true, package: saved });
}

async function handlePackageDelete(request, env) {
  const body = await request.json().catch(() => ({}));
  const password = String(body.password || '').trim();
  const id = String(body.id || '').trim();
  if (!(await verifyAdminRequest(request, env, password))) return json({ error: 'Unauthorized.' }, 401);
  if (!id) return json({ error: 'Missing package id.' }, 400);

  const existing = await supabaseFetch(
    env,
    `/rest/v1/invoice_packages?select=id,is_default&id=eq.${encodeURIComponent(id)}&limit=1`
  )
    .then((rows) => Array.isArray(rows) ? rows[0] : rows)
    .catch(() => null);

  if (!existing) return json({ error: 'Package not found.' }, 404);

  await supabaseFetch(env, `/rest/v1/invoice_packages?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' }
  });
  return json({ ok: true });
}


function cleanIsoDate(value) {
  const s = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function addIsoDays(isoDate, days) {
  if (!isoDate || !Number.isFinite(days) || days <= 0) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.round(days));
  return dt.toISOString().slice(0, 10);
}

const CULL_PREVIEW_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CULL_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const CULL_VALID_COLORS = new Set(['red', 'yellow', 'green', 'blue', 'purple']);
let lastCullSweepAt = 0;

function escapePostgrestIlike(value = '') {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

function parseOptionalCullRating(raw) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 5) return null;
  return n;
}

function parseOptionalCullColor(raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  return CULL_VALID_COLORS.has(s) ? s : false;
}

function sanitizeCullExif(raw) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = {};
  if (typeof obj.camera === 'string' && obj.camera.trim()) out.camera = obj.camera.trim().slice(0, 60);
  if (typeof obj.focal === 'string' && obj.focal.trim()) out.focal = obj.focal.trim().slice(0, 20);
  if (typeof obj.aperture === 'string' && obj.aperture.trim()) out.aperture = obj.aperture.trim().slice(0, 20);
  if (typeof obj.shutter === 'string' && obj.shutter.trim()) out.shutter = obj.shutter.trim().slice(0, 20);
  if (Number.isFinite(Number(obj.iso)) && Number(obj.iso) > 0 && Number(obj.iso) < 2000000) {
    out.iso = Math.round(Number(obj.iso));
  }
  return Object.keys(out).length ? out : null;
}

async function deleteCullSessionR2Prefix(env, sessionId) {
  if (!env.PROOFING_BUCKET || !sessionId) return;
  const prefix = `cull/${sessionId}/`;
  let cursor = undefined;
  do {
    const listed = await env.PROOFING_BUCKET.list({ prefix, cursor });
    const keys = (listed?.objects || []).map((obj) => obj.key).filter(Boolean);
    if (keys.length) await env.PROOFING_BUCKET.delete(keys);
    cursor = listed?.truncated ? listed.cursor : undefined;
  } while (cursor);
}

async function clearCullSessionPreviewsOnly(env, sessionId, nowIso = new Date().toISOString()) {
  await deleteCullSessionR2Prefix(env, sessionId);
  await supabaseFetch(env, `/rest/v1/cull_photos?session_id=eq.${encodeURIComponent(sessionId)}&r2_key=not.like.gdrive:*`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ r2_key: null, thumb_r2_key: null, bytes: 0 })
  });
  await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      previews_expire_at: null,
      previews_cleared_at: nowIso,
      updated_at: nowIso
    })
  });
}

const CULL_ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

async function runCullR2Cleanup(env, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const includeOrphans = Boolean(options.includeOrphans);
  const expiredLimit = Math.max(1, Math.min(50, Number(options.expiredLimit || 20)));
  const orphanMinAgeMs = Number.isFinite(options.orphanMinAgeMs) ? options.orphanMinAgeMs : CULL_ORPHAN_MIN_AGE_MS;
  const maxListPages = Math.max(1, Math.min(50, Number(options.maxListPages || 20)));

  if (!env?.PROOFING_BUCKET) {
    return { ok: true, skipped: true, clearedSessions: 0, deletedOrphanKeys: 0, freedBytes: 0, checkedAt: nowIso };
  }

  let clearedSessions = 0;
  try {
    const expired = await supabaseFetch(
      env,
      `/rest/v1/cull_sessions?select=id&previews_expire_at=not.is.null&previews_expire_at=lt.${encodeURIComponent(nowIso)}&limit=${expiredLimit}`
    );
    const list = Array.isArray(expired) ? expired : [];
    for (const row of list) {
      if (!row?.id) continue;
      await clearCullSessionPreviewsOnly(env, String(row.id), nowIso);
      clearedSessions += 1;
    }
  } catch {
    // Best-effort: schema might not have previews_expire_at yet.
  }

  let deletedOrphanKeys = 0;
  let freedBytes = 0;
  if (includeOrphans) {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const candidatesBySession = new Map();
    let cursor = undefined;
    let pages = 0;
    do {
      const listed = await env.PROOFING_BUCKET.list({ prefix: 'cull/', cursor });
      const objects = Array.isArray(listed?.objects) ? listed.objects : [];
      for (const obj of objects) {
        const key = String(obj?.key || '');
        const match = key.match(/^cull\/([^/]+)\/.+$/);
        if (!match) continue;
        const sid = match[1];
        if (!UUID_RE.test(sid)) continue;
        const uploadedMs = obj?.uploaded ? Date.parse(String(obj.uploaded)) : NaN;
        if (!Number.isFinite(uploadedMs) || nowMs - uploadedMs < orphanMinAgeMs) continue;
        const list = candidatesBySession.get(sid) || [];
        list.push({ key, size: Number(obj?.size || 0) });
        candidatesBySession.set(sid, list);
      }
      cursor = listed?.truncated ? listed.cursor : undefined;
      pages += 1;
    } while (cursor && pages < maxListPages);

    const candidateIds = Array.from(candidatesBySession.keys());
    if (candidateIds.length > 0) {
      const existingIds = new Set();
      let lookupOk = true;
      for (let i = 0; i < candidateIds.length; i += 50) {
        const batch = candidateIds.slice(i, i + 50);
        try {
          const rows = await supabaseFetch(
            env,
            `/rest/v1/cull_sessions?select=id&id=in.(${inFilter(batch)})`
          );
          if (!Array.isArray(rows)) {
            lookupOk = false;
            break;
          }
          for (const row of rows) {
            const id = String(row?.id || '').trim().toLowerCase();
            if (id) existingIds.add(id);
          }
        } catch {
          lookupOk = false;
          break;
        }
      }

      if (lookupOk) {
        const orphanKeys = [];
        for (const [sid, objs] of candidatesBySession.entries()) {
          if (existingIds.has(sid.toLowerCase())) continue;
          for (const item of objs) {
            orphanKeys.push(item.key);
            freedBytes += item.size;
          }
        }
        for (let i = 0; i < orphanKeys.length; i += 500) {
          const chunk = orphanKeys.slice(i, i + 500);
          if (chunk.length) {
            await env.PROOFING_BUCKET.delete(chunk);
            deletedOrphanKeys += chunk.length;
          }
        }
      }
    }
  }

  return { ok: true, clearedSessions, deletedOrphanKeys, freedBytes, checkedAt: nowIso };
}

async function isAuthorizedCullCleanupRequest(request, env) {
  const cronSecret = String(env?.CLEANUP_CRON_SECRET || '').trim();
  const authHeader = String(request?.headers?.get?.('authorization') || '').trim();
  if (cronSecret && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && safeEqual(token, cronSecret)) return true;
  }
  return await verifyAdminSessionCookie(request, env);
}



const GOOGLE_DRIVE_STATE_COOKIE = 'ss_gdrive_oauth_state';
const GOOGLE_DRIVE_TOKEN_PREFIX = 'ss_drive_enc:v1:';

function getGoogleDriveOAuthConfig(env, requestUrl) {
  const clientId = String(env?.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = String(env?.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const origin = requestUrl ? new URL(requestUrl).origin : 'https://starshots.id';
  const redirectUri = `${origin}/api/google-drive-callback`;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    redirectUri,
  };
}

async function encryptDriveToken(env, value = '') {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const keys = await deriveGalleryCipherKeys(env, 'gdrive-token');
  if (!keys.length) throw new Error('Encryption key unavailable.');
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    keys[0],
    new TextEncoder().encode(clean),
  );
  return `${GOOGLE_DRIVE_TOKEN_PREFIX}${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(cipherBuffer))}`;
}

async function decryptDriveToken(env, token = '') {
  const raw = String(token || '').trim();
  if (!raw.startsWith(GOOGLE_DRIVE_TOKEN_PREFIX)) return '';
  const body = raw.slice(GOOGLE_DRIVE_TOKEN_PREFIX.length);
  const dot = body.indexOf('.');
  if (dot <= 0) return '';
  try {
    const iv = base64UrlDecodeBytes(body.slice(0, dot));
    const cipherBytes = base64UrlDecodeBytes(body.slice(dot + 1));
    const keys = await deriveGalleryCipherKeys(env, 'gdrive-token');
    for (const key of keys) {
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
        const decoded = new TextDecoder().decode(plain).trim();
        if (decoded) return decoded;
      } catch {
        // try next key
      }
    }
  } catch {
    // malformed ciphertext
  }
  return '';
}

async function signDriveOAuthState(env, payload) {
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await signSessionPayload(env, 'gdrive-state', encoded);
  return `${encoded}.${sig}`;
}

async function verifyDriveOAuthState(env, token) {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!(await verifySessionSignature(env, 'gdrive-state', encoded, sig))) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecodeBytes(encoded)));
    if (!parsed || !parsed.nonce || !Number.isFinite(Number(parsed.exp)) || Date.now() > Number(parsed.exp)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function loadGoogleDriveConnectionRow(env) {
  try {
    const rows = await supabaseFetch(
      env,
      '/rest/v1/google_drive_connections?select=id,email,access_token_enc,refresh_token_enc,expires_at,scope,updated_at&id=eq.default&limit=1',
    );
    return Array.isArray(rows) ? (rows[0] || null) : rows;
  } catch (err) {
    if (isSchemaError(err)) return { migrationMissing: true };
    throw err;
  }
}

async function getValidGoogleDriveSession(env, requestUrl) {
  const cfg = getGoogleDriveOAuthConfig(env, requestUrl);
  if (!cfg.configured) {
    return { configured: false, connected: false, needsReconnect: false, email: '', accessToken: '' };
  }
  const row = await loadGoogleDriveConnectionRow(env);
  if (row?.migrationMissing) {
    return { configured: true, migrationMissing: true, connected: false, needsReconnect: false, email: '', accessToken: '' };
  }
  if (!row?.id) {
    return { configured: true, connected: false, needsReconnect: false, email: '', accessToken: '' };
  }

  const email = String(row.email || '').trim();
  const accessToken = await decryptDriveToken(env, row.access_token_enc);
  const refreshToken = await decryptDriveToken(env, row.refresh_token_enc);
  const expiresMs = row.expires_at ? Date.parse(row.expires_at) : 0;

  if (accessToken && Number.isFinite(expiresMs) && expiresMs - Date.now() > 90 * 1000) {
    return { configured: true, connected: true, needsReconnect: false, email, accessToken };
  }

  if (!refreshToken) {
    return { configured: true, connected: false, needsReconnect: true, email, accessToken: '' };
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson?.access_token) {
    const invalidGrant = String(tokenJson?.error || '').toLowerCase() === 'invalid_grant';
    return {
      configured: true,
      connected: false,
      needsReconnect: invalidGrant || true,
      email,
      accessToken: '',
    };
  }

  const newExpiresIso = new Date(Date.now() + Math.max(300, Number(tokenJson.expires_in || 3600)) * 1000).toISOString();
  const newAccessEnc = await encryptDriveToken(env, tokenJson.access_token);
  await supabaseFetch(env, '/rest/v1/google_drive_connections?id=eq.default', {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      access_token_enc: newAccessEnc,
      expires_at: newExpiresIso,
      updated_at: new Date().toISOString(),
    }),
  }).catch(() => {});

  return {
    configured: true,
    connected: true,
    needsReconnect: false,
    email,
    accessToken: tokenJson.access_token,
  };
}

async function handleGoogleDriveStatus(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const session = await getValidGoogleDriveSession(env, request.url);
    return json({
      ok: true,
      configured: Boolean(session.configured),
      migrationMissing: Boolean(session.migrationMissing),
      connected: Boolean(session.connected),
      needsReconnect: Boolean(session.needsReconnect),
      email: session.email || '',
    });
  } catch (error) {
    return json({ error: publicServerError('google-drive-status', error, 'Could not check Google Drive status.') }, 500);
  }
}

async function handleGoogleDriveAuth(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const cfg = getGoogleDriveOAuthConfig(env, request.url);
  if (!cfg.configured) {
    return json({ error: 'Google Drive integration is not configured.' }, 503);
  }
  const url = new URL(request.url);
  const returnTo = normalizeDriveReturnTo(url.searchParams.get('returnTo'));
  const nonce = crypto.randomUUID();
  const codeVerifier = randomToken(32);
  const codeChallenge = base64UrlEncode(await sha256Bytes(codeVerifier));
  const state = await signDriveOAuthState(env, {
    nonce,
    returnTo,
    exp: Date.now() + 10 * 60 * 1000,
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', cfg.clientId);
  authUrl.searchParams.set('redirect_uri', cfg.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email');
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Cache-Control': 'no-store',
      'Set-Cookie': `${GOOGLE_DRIVE_STATE_COOKIE}=${encodeURIComponent(`${nonce}.${codeVerifier}`)}; Path=/api/google-drive-callback; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    },
  });
}

async function handleGoogleDriveCallback(request, env) {
  const url = new URL(request.url);
  const clearCookie = `${GOOGLE_DRIVE_STATE_COOKIE}=; Path=/api/google-drive-callback; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  const redirectWith = (targetPath, params) => {
    const dest = new URL(targetPath, url.origin);
    for (const [k, v] of Object.entries(params || {})) {
      if (v) dest.searchParams.set(k, v);
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: dest.toString(),
        'Cache-Control': 'no-store',
        'Set-Cookie': clearCookie,
      },
    });
  };

  if (!(await verifyAdminSessionCookie(request, env))) {
    return redirectWith('/db', { drive: 'error', reason: 'admin_required' });
  }

  const oauthErr = String(url.searchParams.get('error') || '').trim();
  if (oauthErr) {
    return redirectWith('/db', { drive: 'error', reason: oauthErr });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  const stateToken = String(url.searchParams.get('state') || '').trim();
  const rawStateCookie = getCookie(request, GOOGLE_DRIVE_STATE_COOKIE);
  const dotIdx = rawStateCookie.indexOf('.');
  const cookieNonce = dotIdx > 0 ? rawStateCookie.slice(0, dotIdx) : rawStateCookie;
  const codeVerifier = dotIdx > 0 ? rawStateCookie.slice(dotIdx + 1) : '';
  const parsedState = await verifyDriveOAuthState(env, stateToken);
  if (!parsedState || !cookieNonce || !safeEqual(parsedState.nonce, cookieNonce) || !code) {
    return redirectWith('/db', { drive: 'error', reason: 'invalid_state' });
  }

  const returnTo = normalizeDriveReturnTo(parsedState.returnTo);
  const cfg = getGoogleDriveOAuthConfig(env, request.url);
  if (!cfg.configured) {
    return redirectWith(returnTo, { drive: 'error', reason: 'not_configured' });
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: 'authorization_code',
        ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token) {
      return redirectWith(returnTo, { drive: 'error', reason: 'token_exchange_failed' });
    }

    let email = '';
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    }).catch(() => null);
    if (userRes?.ok) {
      const userJson = await userRes.json().catch(() => ({}));
      email = String(userJson?.email || '').trim();
    }

    const existing = await loadGoogleDriveConnectionRow(env);
    if (existing?.migrationMissing) {
      return redirectWith(returnTo, { drive: 'error', reason: 'migration_missing' });
    }

    const accessEnc = await encryptDriveToken(env, tokenJson.access_token);
    const refreshEnc = tokenJson.refresh_token
      ? await encryptDriveToken(env, tokenJson.refresh_token)
      : (existing?.refresh_token_enc || '');
    const expiresIso = new Date(Date.now() + Math.max(300, Number(tokenJson.expires_in || 3600)) * 1000).toISOString();
    const nowIso = new Date().toISOString();

    await supabaseFetch(env, '/rest/v1/google_drive_connections?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        id: 'default',
        email: email || existing?.email || '',
        access_token_enc: accessEnc,
        refresh_token_enc: refreshEnc,
        expires_at: expiresIso,
        scope: String(tokenJson.scope || ''),
        updated_at: nowIso,
      }),
    });

    return redirectWith(returnTo, { drive: 'connected' });
  } catch {
    return redirectWith(returnTo, { drive: 'error', reason: 'callback_failed' });
  }
}

async function handleGoogleDriveDisconnect(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const row = await loadGoogleDriveConnectionRow(env);
    const revokeEnc = row?.refresh_token_enc || row?.access_token_enc;
    if (revokeEnc) {
      const token = await decryptDriveToken(env, revokeEnc);
      if (token) {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }),
        }).catch(() => {});
      }
    }
    await supabaseFetch(env, '/rest/v1/google_drive_connections?id=eq.default', {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    }).catch(() => {});
    return json({ ok: true });
  } catch (error) {
    return json({ error: publicServerError('google-drive-disconnect', error, 'Could not disconnect Google Drive.') }, 500);
  }
}

async function handleGoogleDriveFindFolder(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const url = new URL(request.url);
    const folderUrl = String(url.searchParams.get('url') || '').trim();
    const nameQuery = String(url.searchParams.get('name') || '').trim();
    const rootFolderName = String(url.searchParams.get('rootFolder') || '').trim();
    const directId = parseGoogleDriveFolderId(folderUrl);

    if (directId) {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(directId)}?fields=id,name,mimeType,modifiedTime,webViewLink,trashed&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${session.accessToken}` } },
      );
      if (metaRes.ok) {
        const meta = await metaRes.json().catch(() => null);
        if (meta?.id && !meta.trashed && meta.mimeType === 'application/vnd.google-apps.folder') {
          return json({
            ok: true,
            matchedBy: 'url',
            scopedRoot: null,
            folders: [{
              id: meta.id,
              name: meta.name || '',
              modifiedTime: meta.modifiedTime || '',
              webViewLink: meta.webViewLink || '',
            }],
          });
        }
      }
    }

    let scopedRoot = null;
    if (rootFolderName) {
      const rootUrl = new URL('https://www.googleapis.com/drive/v3/files');
      rootUrl.searchParams.set('q', buildDriveExactFolderQuery(rootFolderName));
      rootUrl.searchParams.set('fields', 'files(id,name)');
      rootUrl.searchParams.set('pageSize', '5');
      rootUrl.searchParams.set('supportsAllDrives', 'true');
      rootUrl.searchParams.set('includeItemsFromAllDrives', 'true');
      const rootRes = await fetch(rootUrl.toString(), {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (rootRes.ok) {
        const rootData = await rootRes.json().catch(() => ({}));
        const hit = Array.isArray(rootData.files) ? rootData.files[0] : null;
        if (hit?.id) scopedRoot = { id: String(hit.id), name: String(hit.name || rootFolderName) };
      }
    }

    const q = buildDriveFolderSearchQuery(nameQuery, scopedRoot?.id || '');
    const searchUrl = new URL('https://www.googleapis.com/drive/v3/files');
    searchUrl.searchParams.set('q', q);
    searchUrl.searchParams.set('fields', 'files(id,name,modifiedTime,webViewLink)');
    searchUrl.searchParams.set('orderBy', 'modifiedTime desc');
    searchUrl.searchParams.set('pageSize', '30');
    searchUrl.searchParams.set('supportsAllDrives', 'true');
    searchUrl.searchParams.set('includeItemsFromAllDrives', 'true');

    const res = await fetch(searchUrl.toString(), {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return driveUpstreamErrorResponse('google-drive-find-folder', res.status, data, 'Could not search Google Drive folders.');
    }
    const folders = Array.isArray(data.files) ? data.files : [];
    return json({ ok: true, matchedBy: nameQuery ? 'name' : 'recent', scopedRoot, folders });
  } catch (error) {
    return json({ error: publicServerError('google-drive-find-folder', error, 'Could not search Google Drive.') }, 500);
  }
}

async function handleGoogleDriveListImages(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const url = new URL(request.url);
    const folderId = parseGoogleDriveFolderId(url.searchParams.get('folderId'));
    const pageToken = String(url.searchParams.get('pageToken') || '').trim();
    if (!folderId) return json({ error: 'Invalid or missing folderId.' }, 400);

    const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
    listUrl.searchParams.set(
      'q',
      `'${folderId}' in parents and trashed = false and (mimeType contains 'image/') and mimeType != 'image/svg+xml'`,
    );
    listUrl.searchParams.set(
      'fields',
      'nextPageToken,files(id,name,mimeType,size,imageMediaMetadata(time,width,height))',
    );
    listUrl.searchParams.set('orderBy', 'name');
    listUrl.searchParams.set('pageSize', '60');
    listUrl.searchParams.set('supportsAllDrives', 'true');
    listUrl.searchParams.set('includeItemsFromAllDrives', 'true');
    if (pageToken) listUrl.searchParams.set('pageToken', pageToken);

    const res = await fetch(listUrl.toString(), {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return driveUpstreamErrorResponse('google-drive-list-images', res.status, data, 'Could not list Drive images.');
    }

    const files = (Array.isArray(data.files) ? data.files : []).map((f) => ({
      id: String(f.id || ''),
      name: String(f.name || ''),
      mimeType: String(f.mimeType || 'image/jpeg'),
      size: Number(f.size || 0),
      time: String(f.imageMediaMetadata?.time || ''),
      width: Number(f.imageMediaMetadata?.width || 0),
      height: Number(f.imageMediaMetadata?.height || 0),
    }));
    return json({ ok: true, files, nextPageToken: data.nextPageToken || '' });
  } catch (error) {
    return json({ error: publicServerError('google-drive-list-images', error, 'Could not list Drive images.') }, 500);
  }
}

const SAFE_PROXY_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);

function normalizeProxyMime(raw) {
  return String(raw || '').split(';')[0].trim().toLowerCase();
}

function isSafeProxyImageMime(raw) {
  const mime = normalizeProxyMime(raw);
  return Boolean(mime && SAFE_PROXY_IMAGE_MIMES.has(mime));
}

const SAFE_PROXY_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/mp2t',
  'video/x-matroska',
]);

function isSafeProxyVideoMime(raw) {
  const mime = normalizeProxyMime(raw);
  return Boolean(mime && SAFE_PROXY_VIDEO_MIMES.has(mime));
}

function sanitizeHttpRangeHeader(raw) {
  const val = String(raw || '').trim();
  if (!val || val.length > 120) return '';
  return /^bytes=\d*-\d*(,\s*\d*-\d*)*$/i.test(val) ? val : '';
}

function isSafeDriveThumbUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    return u.protocol === 'https:' && (u.hostname === 'drive.google.com' || u.hostname.endsWith('.googleusercontent.com'));
  } catch {
    return false;
  }
}

function sanitizeDownloadFilename(rawName, fallback = 'photo.jpg') {
  const clean = String(rawName || fallback).replace(/["\\\r\n;]+/g, '_').trim();
  return clean || fallback;
}

async function handleGoogleDriveFileGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const url = new URL(request.url);
    const fileId = parseGoogleDriveFolderId(url.searchParams.get('id'));
    const variant = String(url.searchParams.get('variant') || 'thumb').trim().toLowerCase();
    if (!fileId) return json({ error: 'Invalid file id.' }, 400);

    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,thumbnailLink,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${session.accessToken}` } },
    );
    const meta = metaRes.ok ? await metaRes.json().catch(() => ({})) : {};
    if (meta?.mimeType && !isSafeProxyImageMime(meta.mimeType)) {
      return json({ error: 'Unsupported media type.' }, 415);
    }

    if ((variant === 'thumb' || variant === 'preview') && meta?.thumbnailLink) {
      const sizePx = variant === 'preview' ? 2048 : 800;
      const sizedUrl = buildSizedDriveThumbUrl(meta.thumbnailLink, sizePx);
      if (isSafeDriveThumbUrl(sizedUrl)) {
        const thumbRes = await fetch(sizedUrl, {
          headers: { Authorization: `Bearer ${session.accessToken}` },
          redirect: 'manual',
        });
        const thumbMime = normalizeProxyMime(thumbRes.headers.get('Content-Type') || 'image/jpeg');
        if (thumbRes.ok && isSafeProxyImageMime(thumbMime)) {
          return new Response(thumbRes.body, {
            status: 200,
            headers: {
              'Content-Type': thumbMime,
              'Cache-Control': 'private, max-age=86400',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "default-src 'none'; sandbox",
            },
          });
        }
      }
    }

    const mediaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${session.accessToken}` } },
    );
    if (!mediaRes.ok) {
      return json({ error: 'Could not read file from Google Drive.' }, mediaRes.status);
    }
    const mediaMime = normalizeProxyMime(mediaRes.headers.get('Content-Type') || meta?.mimeType || '');
    if (!isSafeProxyImageMime(mediaMime)) {
      return json({ error: 'Unsupported media type.' }, 415);
    }
    const headers = {
      'Content-Type': mediaMime,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    };
    if (variant === 'full') {
      headers['Content-Disposition'] = `attachment; filename="${sanitizeDownloadFilename(meta?.name)}"`;
    }
    return new Response(mediaRes.body, { status: 200, headers });
  } catch (error) {
    return json({ error: publicServerError('google-drive-file', error, 'Could not fetch Drive file.') }, 500);
  }
}

function buildSizedDriveThumbUrl(rawUrl, sizePx) {
  const url = String(rawUrl || '').trim();
  if (!url) return '';
  if (/=[sw]\d+[^&]*$/i.test(url)) {
    return url.replace(/=[sw]\d+[^&]*$/i, `=s${sizePx}`);
  }
  if (/[?&]sz=[sw]\d+/i.test(url)) {
    return url.replace(/([?&]sz=)[sw]\d+[^&]*/i, `$1s${sizePx}`);
  }
  return `${url}=s${sizePx}`;
}

async function streamGoogleDriveFileResponse(accessToken, fileId, variant = 'preview') {
  const metaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,thumbnailLink,mimeType&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const meta = metaRes.ok ? await metaRes.json().catch(() => ({})) : {};
  if (meta?.mimeType && !isSafeProxyImageMime(meta.mimeType)) {
    return new Response('Unsupported media type.', { status: 415 });
  }
  if ((variant === 'thumb' || variant === 'preview') && meta?.thumbnailLink) {
    const sizePx = variant === 'preview' ? 2048 : 800;
    const sizedUrl = buildSizedDriveThumbUrl(meta.thumbnailLink, sizePx);
    if (isSafeDriveThumbUrl(sizedUrl)) {
      const thumbRes = await fetch(sizedUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
        redirect: 'manual',
      });
      const thumbMime = normalizeProxyMime(thumbRes.headers.get('Content-Type') || 'image/jpeg');
      if (thumbRes.ok && isSafeProxyImageMime(thumbMime)) {
        return new Response(thumbRes.body, {
          status: 200,
          headers: {
            'Content-Type': thumbMime,
            'Cache-Control': 'private, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
          },
        });
      }
    }
  }
  const mediaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!mediaRes.ok) {
    return new Response('Could not read file from Google Drive.', { status: mediaRes.status });
  }
  const mediaMime = normalizeProxyMime(mediaRes.headers.get('Content-Type') || meta?.mimeType || '');
  if (!isSafeProxyImageMime(mediaMime)) {
    return new Response('Unsupported media type.', { status: 415 });
  }
  const headers = {
    'Content-Type': mediaMime,
    'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (variant === 'full') {
    headers['Content-Disposition'] = `attachment; filename="${sanitizeDownloadFilename(meta?.name)}"`;
  }
  return new Response(mediaRes.body, { status: 200, headers });
}

async function handleCullImportDrive(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body?.sessionId || '').trim();
    const folderId = parseGoogleDriveFolderId(body?.folderId || body?.folderUrl);
    if (!sessionId || !folderId) {
      return json({ error: 'Missing sessionId or valid Google Drive folderId.' }, 400);
    }

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const existing = await loadCullPhotosForSession(env, sessionId);
    const existingDriveIds = new Set();
    const existingNames = new Set();
    let maxSortOrder = 0;
    for (const r of existing.rows || []) {
      const k = String(r.r2_key || '');
      if (k.startsWith('gdrive:')) existingDriveIds.add(k.slice(7));
      if (r.exif?.driveFileId) existingDriveIds.add(String(r.exif.driveFileId));
      if (r.filename) existingNames.add(String(r.filename).toLowerCase());
      if (Number(r.sort_order || 0) > maxSortOrder) maxSortOrder = Number(r.sort_order || 0);
    }

    const allFiles = [];
    let pageToken = '';
    for (let page = 0; page < 20; page += 1) {
      const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
      listUrl.searchParams.set(
        'q',
        `'${folderId}' in parents and trashed = false and (mimeType contains 'image/') and mimeType != 'image/svg+xml'`,
      );
      listUrl.searchParams.set(
        'fields',
        'nextPageToken,files(id,name,mimeType,size,imageMediaMetadata(time,width,height,cameraModel,focalLength,aperture,exposureTime,isoSpeed))',
      );
      listUrl.searchParams.set('orderBy', 'name');
      listUrl.searchParams.set('pageSize', '100');
      listUrl.searchParams.set('supportsAllDrives', 'true');
      listUrl.searchParams.set('includeItemsFromAllDrives', 'true');
      if (pageToken) listUrl.searchParams.set('pageToken', pageToken);

      const res = await fetch(listUrl.toString(), {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return driveUpstreamErrorResponse('cull-import-drive', res.status, data, 'Could not list Drive folder images.');
      }
      const batch = Array.isArray(data.files) ? data.files : [];
      allFiles.push(...batch);
      pageToken = String(data.nextPageToken || '').trim();
      if (!pageToken || allFiles.length >= 2000) break;
    }

    const normalized = allFiles
      .map((f) => {
        const meta = f.imageMediaMetadata || {};
        const capturedAt = parseExifDateTimeOriginal(meta.time);
        const exif = {
          driveFileId: String(f.id || ''),
          driveFolderId: folderId,
          width: Number(meta.width || 0) || undefined,
          height: Number(meta.height || 0) || undefined,
          camera: meta.cameraModel ? String(meta.cameraModel).slice(0, 60) : undefined,
          focal: meta.focalLength ? `${Math.round(Number(meta.focalLength))}mm` : undefined,
          aperture: meta.aperture ? `f/${Number(meta.aperture).toFixed(1)}` : undefined,
          iso: Number.isFinite(Number(meta.isoSpeed)) ? Math.round(Number(meta.isoSpeed)) : undefined,
        };
        return {
          id: String(f.id || ''),
          name: String(f.name || 'photo.jpg').trim(),
          size: Number(f.size || 0),
          capturedAt,
          exif,
        };
      })
      .filter((f) => f.id && !existingDriveIds.has(f.id) && !existingNames.has(f.name.toLowerCase()));

    normalized.sort((a, b) => {
      const ta = a.capturedAt ? Date.parse(a.capturedAt) : NaN;
      const tb = b.capturedAt ? Date.parse(b.capturedAt) : NaN;
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const nowIso = new Date().toISOString();
    let importedCount = 0;
    const CHUNK = 100;
    for (let i = 0; i < normalized.length; i += CHUNK) {
      const slice = normalized.slice(i, i + CHUNK).map((f, idx) => ({
        session_id: sessionId,
        filename: f.name,
        r2_key: `gdrive:${f.id}`,
        thumb_r2_key: `gdrive:${f.id}`,
        sort_order: maxSortOrder + i + idx + 1,
        status: 'unflagged',
        rating: 0,
        captured_at: f.capturedAt,
        exif: f.exif,
        bytes: f.size,
        updated_at: nowIso,
      }));
      await supabaseFetch(env, '/rest/v1/cull_photos', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(slice),
      });
      importedCount += slice.length;
    }

    await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ updated_at: nowIso }),
    }).catch(() => {});

    return json({
      ok: true,
      importedCount,
      skippedCount: allFiles.length - importedCount,
      totalInFolder: allFiles.length,
    });
  } catch (error) {
    return json({ error: publicServerError('cull-import-drive', error, 'Could not import photos from Google Drive.') }, 500);
  }
}

async function findExactDriveFolder(accessToken, folderName, parentId = '') {
  const findUrl = new URL('https://www.googleapis.com/drive/v3/files');
  findUrl.searchParams.set('q', buildDriveExactFolderQuery(folderName, parentId));
  findUrl.searchParams.set('fields', 'files(id,name,webViewLink)');
  findUrl.searchParams.set('pageSize', '1');
  findUrl.searchParams.set('supportsAllDrives', 'true');
  findUrl.searchParams.set('includeItemsFromAllDrives', 'true');
  const findRes = await fetch(findUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!findRes.ok) return null;
  const found = await findRes.json().catch(() => ({}));
  const hit = Array.isArray(found?.files) ? found.files[0] : null;
  return hit?.id ? { id: String(hit.id), name: String(hit.name || folderName), webViewLink: String(hit.webViewLink || '') } : null;
}

async function ensureDriveSubfolderInfo(accessToken, parentId, folderName) {
  const existing = await findExactDriveFolder(accessToken, folderName, parentId);
  if (existing) {
    return { ...existing, created: false };
  }
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,webViewLink', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  const created = await createRes.json().catch(() => ({}));
  if (!createRes.ok || !created?.id) {
    throw new Error(created?.error?.message || `Could not create ${folderName} folder in Google Drive.`);
  }
  return {
    id: String(created.id),
    name: String(created.name || folderName),
    webViewLink: String(created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`),
    created: true,
  };
}

async function findDriveSubfolderInfo(accessToken, parentId, folderName) {
  const existing = await findExactDriveFolder(accessToken, folderName, parentId);
  if (!existing?.id) return null;
  return {
    id: existing.id,
    name: existing.name || folderName,
    webViewLink: String(existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`),
    created: false,
  };
}

async function ensureEventDriveFolders(env, requestUrl, folderName, { createMissing = false } = {}) {
  const cleanName = String(folderName || '').trim();
  if (!cleanName) return { connected: false, editedFolder: null, rawFolder: null };
  const session = await getValidGoogleDriveSession(env, requestUrl);
  if (!session.connected || !session.accessToken) {
    return { connected: false, editedFolder: null, rawFolder: null };
  }
  const [stsRoot, rawRoot] = await Promise.all([
    findExactDriveFolder(session.accessToken, '@starshots.id'),
    findExactDriveFolder(session.accessToken, 'FULL RAW'),
  ]);
  const resolver = createMissing ? ensureDriveSubfolderInfo : findDriveSubfolderInfo;
  const [editedFolder, rawFolder] = await Promise.all([
    stsRoot?.id ? resolver(session.accessToken, stsRoot.id, cleanName).catch(() => null) : Promise.resolve(null),
    rawRoot?.id ? resolver(session.accessToken, rawRoot.id, cleanName).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    connected: true,
    stsRootFound: Boolean(stsRoot?.id),
    rawRootFound: Boolean(rawRoot?.id),
    editedFolder,
    rawFolder,
  };
}

async function handleGoogleDriveSyncFolders(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body?.deliveryId || '').trim();
    let folderName = String(body?.folderName || '').trim();
    let delivery = null;
    if (deliveryId) {
      delivery = await getDeliveryById(env, deliveryId);
      if (!folderName && delivery?.folder_name) {
        folderName = String(delivery.folder_name).trim();
      }
    }
    if (!folderName) {
      return json({ error: 'Missing folderName.' }, 400);
    }

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const createMissing = Boolean(body?.createMissing);
    const result = await ensureEventDriveFolders(env, request.url, folderName, { createMissing });
    let linkedDriveUrl = '';

    let updatedDriveLink = false;
    if (delivery?.id && result.editedFolder?.webViewLink) {
      const existingLinks = await getLinksByDeliveryId(env, delivery.id);
      const existingGd = existingLinks.find((l) => {
        const s = String(l?.service || '').toLowerCase();
        return s === 'gd' || s === 'drive' || s === 'google drive';
      });
      if (!existingGd) {
        const shortCode = explicitShortCode(delivery) || deliveryShortCode(delivery) || randomShortCode();
        const baseSlug = String(delivery.base_slug || cleanSlug(folderName) || 'gallery').trim();
        await supabaseFetch(env, '/rest/v1/delivery_links', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify([{
            delivery_id: delivery.id,
            service: 'gd',
            original_url: result.editedFolder.webViewLink,
            slug: `${baseSlug}-${shortCode}`,
            short_path: `/${shortCode}`,
            link_done: Boolean(delivery.delivery_done),
          }]),
        }).catch(() => {});
        linkedDriveUrl = result.editedFolder.webViewLink;
      } else if (
        existingGd.id
        && String(existingGd.original_url || '').trim() !== result.editedFolder.webViewLink
      ) {
        await supabaseFetch(env, `/rest/v1/delivery_links?id=eq.${encodeURIComponent(existingGd.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ original_url: result.editedFolder.webViewLink }),
        }).catch(() => {});
        linkedDriveUrl = result.editedFolder.webViewLink;
        updatedDriveLink = true;
      }
    }

    return json({
      ok: true,
      folderName,
      ...result,
      linkedDriveUrl,
      updatedDriveLink,
    });
  } catch (error) {
    return json({ error: publicServerError('google-drive-sync-folders', error, 'Could not sync Google Drive folders.') }, 500);
  }
}

async function handleGoogleDriveUploadPhoto(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const form = await request.formData();
    const file = form.get('file');
    const filename = String(form.get('filename') || (file && file.name) || 'photo.jpg').trim();
    const folderName = String(form.get('folderName') || '').trim();
    let folderId = parseGoogleDriveFolderId(form.get('folderId'));

    if (!file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'Missing image file.' }, 400);
    }

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    if (!folderId) {
      if (!folderName) return json({ error: 'Missing target folderName or folderId.' }, 400);
      const stsRoot = await findExactDriveFolder(session.accessToken, '@starshots.id');
      if (!stsRoot?.id) {
        return json({ error: 'Root folder "@starshots.id" not found in Google Drive.' }, 404);
      }
      const ensured = await ensureDriveSubfolderInfo(session.accessToken, stsRoot.id, folderName);
      folderId = ensured.id;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const contentType = String(file.type || (filename.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'));

    // Check if file with same name already exists inside folderId -> overwrite in-place
    const findUrl = new URL('https://www.googleapis.com/drive/v3/files');
    findUrl.searchParams.set(
      'q',
      `'${folderId}' in parents and trashed = false and name = '${escapeDriveQueryLiteral(filename)}'`,
    );
    findUrl.searchParams.set('fields', 'files(id,name)');
    findUrl.searchParams.set('pageSize', '1');
    findUrl.searchParams.set('supportsAllDrives', 'true');
    findUrl.searchParams.set('includeItemsFromAllDrives', 'true');
    const findRes = await fetch(findUrl.toString(), {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const findData = findRes.ok ? await findRes.json().catch(() => ({})) : {};
    const existingId = String(findData?.files?.[0]?.id || '').trim();

    if (existingId) {
      const patchRes = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=media&supportsAllDrives=true&fields=id,name`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': contentType,
          },
          body: bytes,
        },
      );
      const patched = await patchRes.json().catch(() => ({}));
      if (!patchRes.ok || !patched?.id) {
        return driveUpstreamErrorResponse('google-drive-upload-photo', patchRes.status || 502, patched, 'Could not update photo in Google Drive.');
      }
      return json({ ok: true, fileId: String(patched.id), name: String(patched.name || filename), folderId, updated: true });
    }

    const boundary = `ss_drive_${randomToken(12)}`;
    const encoder = new TextEncoder();
    const metaPart = encoder.encode(
      `--${boundary}
Content-Type: application/json; charset=UTF-8

${JSON.stringify({
        name: filename,
        parents: [folderId],
      })}
--${boundary}
Content-Type: ${contentType}

`,
    );
    const endPart = encoder.encode(`
--${boundary}--`);
    const body = new Uint8Array(metaPart.length + bytes.length + endPart.length);
    body.set(metaPart, 0);
    body.set(bytes, metaPart.length);
    body.set(endPart, metaPart.length + bytes.length);

    const uploadRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const uploaded = await uploadRes.json().catch(() => ({}));
    if (!uploadRes.ok || !uploaded?.id) {
      return driveUpstreamErrorResponse('google-drive-upload-photo', uploadRes.status || 502, uploaded, 'Could not upload photo to Google Drive.');
    }
    return json({ ok: true, fileId: String(uploaded.id), name: String(uploaded.name || filename), folderId, updated: false });
  } catch (error) {
    return json({ error: publicServerError('google-drive-upload-photo', error, 'Could not upload photo to Google Drive.') }, 500);
  }
}

async function ensureDriveSubfolder(accessToken, parentId, folderName) {
  const findUrl = new URL('https://www.googleapis.com/drive/v3/files');
  findUrl.searchParams.set('q', buildDriveExactFolderQuery(folderName, parentId));
  findUrl.searchParams.set('fields', 'files(id,name)');
  findUrl.searchParams.set('pageSize', '1');
  findUrl.searchParams.set('supportsAllDrives', 'true');
  findUrl.searchParams.set('includeItemsFromAllDrives', 'true');
  const findRes = await fetch(findUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (findRes.ok) {
    const found = await findRes.json().catch(() => ({}));
    if (found?.files?.[0]?.id) return String(found.files[0].id);
  }
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  const created = await createRes.json().catch(() => ({}));
  if (!createRes.ok || !created?.id) {
    throw new Error(created?.error?.message || `Could not create ${folderName} folder in Google Drive.`);
  }
  return String(created.id);
}

async function handleGoogleDriveBatchRename(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body?.sessionId || '').trim();
    const clientPrefix = String(body?.clientPrefix || '').trim();
    const includeRatingSuffix = Boolean(body?.includeRatingSuffix);
    const moveRejected = body?.moveRejected !== false;
    const dryRun = Boolean(body?.dryRun);
    if (!sessionId) return json({ error: 'Missing sessionId.' }, 400);

    const loaded = await loadCullPhotosForSession(env, sessionId);
    const serialized = (loaded.rows || []).map(serializeCullPhoto);
    const plan = buildDriveBatchRenamePlan(serialized, {
      clientPrefix,
      includeRatingSuffix,
      moveRejected,
    });

    if (dryRun) {
      return json({
        ok: true,
        dryRun: true,
        totalLinked: plan.totalLinked,
        renameCount: plan.renames.length,
        moveRejectedCount: plan.moves.length,
        unchangedCount: plan.unchangedCount,
        sampleRenames: plan.renames.slice(0, 8),
        sampleMoves: plan.moves.slice(0, 5),
      });
    }

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ error: 'Google Drive is not connected.', needsConnect: true }, 401);
    }

    const folderId = parseGoogleDriveFolderId(
      body?.folderId || serialized.find((p) => p.driveFolderId)?.driveFolderId || '',
    );

    let renamed = 0;
    let movedRejected = 0;
    let failed = 0;
    let rejectedFolderId = '';

    if (plan.moves.length > 0 && folderId) {
      rejectedFolderId = await ensureDriveSubfolder(session.accessToken, folderId, '_Rejected');
    }

    const runWithConcurrency = async (items, limit, fn) => {
      let cursor = 0;
      const worker = async () => {
        while (cursor < items.length) {
          const item = items[cursor];
          cursor += 1;
          await fn(item);
        }
      };
      await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => worker()));
    };

    const nowIso = new Date().toISOString();
    await runWithConcurrency(plan.renames, 5, async (item) => {
      try {
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.driveFileId)}?supportsAllDrives=true&fields=id,name`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${session.accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ name: item.newName }),
          },
        );
        if (!res.ok) {
          failed += 1;
          return;
        }
        renamed += 1;
        await supabaseFetch(env, `/rest/v1/cull_photos?id=eq.${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ filename: item.newName, updated_at: nowIso }),
        }).catch(() => {});
      } catch {
        failed += 1;
      }
    });

    if (rejectedFolderId && plan.moves.length > 0) {
      await runWithConcurrency(plan.moves, 5, async (item) => {
        try {
          const moveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.driveFileId)}?supportsAllDrives=true&addParents=${encodeURIComponent(rejectedFolderId)}&removeParents=${encodeURIComponent(folderId)}&fields=id,parents`;
          const res = await fetch(moveUrl, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${session.accessToken}` },
          });
          if (!res.ok) {
            failed += 1;
            return;
          }
          movedRejected += 1;
        } catch {
          failed += 1;
        }
      });
    }

    return json({
      ok: true,
      renamed,
      movedRejected,
      unchangedCount: plan.unchangedCount,
      failed,
      rejectedFolderId,
    });
  } catch (error) {
    return json({ error: publicServerError('google-drive-batch-rename', error, 'Could not batch rename files in Google Drive.') }, 500);
  }
}

async function resolvePublicGalleryDeliveryAccess(request, env, deliveryId, guestCodeRaw = '') {
  const cleanId = String(deliveryId || '').trim();
  const cleanGuest = cleanGuestCode(guestCodeRaw || '');
  if (!cleanId) return null;

  if (cleanGuest) {
    const isAdmin = await verifyAdminSessionCookie(request, env);
    if (!isAdmin && !getCookie(request, GUEST_SESSION_COOKIE)) return null;
    const guestDelivery = await getDeliveryByGuestCode(env, cleanGuest);
    if (guestDelivery?.id && String(guestDelivery.id) === cleanId) {
      if (isAdmin || await verifyGuestSessionCookie(request, env, guestDelivery)) {
        return guestDelivery;
      }
    }
    return null;
  }

  const isAdmin = await verifyAdminSessionCookie(request, env);
  const isUnlocked = isAdmin || await verifyGallerySessionCookie(request, env, cleanId);
  if (!isUnlocked) return null;

  const rows = await supabaseFetch(
    env,
    `/rest/v1/deliveries?select=id,folder_name,client_name,title,delivery_done&id=eq.${encodeURIComponent(cleanId)}&limit=1`,
  );
  return Array.isArray(rows) ? (rows[0] || null) : rows;
}

async function resolveDeliveryDriveFolderId(env, accessToken, delivery) {
  if (!delivery?.id) return '';
  const folderName = String(delivery.folder_name || '').trim();

  // Priority #1: exact folder_name inside root "@starshots.id"
  if (folderName) {
    const rootUrl = new URL('https://www.googleapis.com/drive/v3/files');
    rootUrl.searchParams.set('q', buildDriveExactFolderQuery('@starshots.id'));
    rootUrl.searchParams.set('fields', 'files(id,name)');
    rootUrl.searchParams.set('pageSize', '1');
    rootUrl.searchParams.set('supportsAllDrives', 'true');
    rootUrl.searchParams.set('includeItemsFromAllDrives', 'true');
    const rootRes = await fetch(rootUrl.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (rootRes.ok) {
      const rootData = await rootRes.json().catch(() => ({}));
      const rootId = String(rootData?.files?.[0]?.id || '').trim();
      if (rootId) {
        const matchUrl = new URL('https://www.googleapis.com/drive/v3/files');
        matchUrl.searchParams.set('q', buildDriveExactFolderQuery(folderName, rootId));
        matchUrl.searchParams.set('fields', 'files(id,name)');
        matchUrl.searchParams.set('pageSize', '1');
        matchUrl.searchParams.set('supportsAllDrives', 'true');
        matchUrl.searchParams.set('includeItemsFromAllDrives', 'true');
        const matchRes = await fetch(matchUrl.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (matchRes.ok) {
          const matchData = await matchRes.json().catch(() => ({}));
          const matchedId = String(matchData?.files?.[0]?.id || '').trim();
          if (matchedId) return matchedId;
        }
      }
    }
  }

  // Fallback #2: saved Google Drive link on delivery_links
  const links = await getLinksByDeliveryId(env, delivery.id);
  for (const link of links) {
    const svc = String(link?.service || '').trim().toLowerCase();
    if (svc === 'gd' || svc === 'drive' || svc === 'google drive') {
      const parsed = parseGoogleDriveFolderId(link?.original_url || link?.url || '');
      if (parsed) return parsed;
    }
  }
  return '';
}

async function listDirectDriveSubfolders(accessToken, parentFolderId) {
  const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
  listUrl.searchParams.set(
    'q',
    `'${parentFolderId}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
  );
  listUrl.searchParams.set('fields', 'files(id,name)');
  listUrl.searchParams.set('orderBy', 'name');
  listUrl.searchParams.set('pageSize', '50');
  listUrl.searchParams.set('supportsAllDrives', 'true');
  listUrl.searchParams.set('includeItemsFromAllDrives', 'true');
  const res = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return (Array.isArray(data.files) ? data.files : [])
    .filter((f) => f?.id && isVideoSubfolderName(f.name))
    .map((f) => ({ id: String(f.id), name: String(f.name || '').trim() }));
}

async function listAllowedDriveVideoFolders(accessToken, rootFolderId) {
  const level1 = await listDirectDriveSubfolders(accessToken, rootFolderId).catch(() => []);
  const folders = [...level1];
  const seen = new Set(level1.map((f) => f.id));
  const videoContainers = level1.filter((f) => /^@?videos?$/i.test(f.name));
  if (videoContainers.length > 0) {
    const nestedLists = await Promise.all(
      videoContainers.map((container) => listDirectDriveSubfolders(accessToken, container.id).catch(() => [])),
    );
    for (const nested of nestedLists) {
      for (const sub of nested) {
        if (!seen.has(sub.id)) {
          seen.add(sub.id);
          folders.push(sub);
        }
      }
    }
  }
  return folders;
}

async function listDriveVideosInFolder(accessToken, targetFolderId, folderName = '') {
  const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
  listUrl.searchParams.set(
    'q',
    `'${targetFolderId}' in parents and trashed = false and (mimeType contains 'video/')`,
  );
  listUrl.searchParams.set(
    'fields',
    'files(id,name,mimeType,size,videoMediaMetadata(width,height,durationMillis))',
  );
  listUrl.searchParams.set('orderBy', 'name');
  listUrl.searchParams.set('pageSize', '50');
  listUrl.searchParams.set('supportsAllDrives', 'true');
  listUrl.searchParams.set('includeItemsFromAllDrives', 'true');
  const res = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return (Array.isArray(data.files) ? data.files : [])
    .filter((f) => f?.id && isSafeProxyVideoMime(f.mimeType))
    .map((f) => ({ file: f, folderName }));
}

async function handlePublicDriveGalleryGet(request, env) {
  const limited = enforceRateLimit(request, 'public-drive-gallery', { limit: 60, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 }, false);
  if (limited) return limited;
  try {
    const url = new URL(request.url);
    const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
    const guestCode = cleanGuestCode(url.searchParams.get('guestCode') || '');
    const delivery = await resolvePublicGalleryDeliveryAccess(request, env, deliveryId, guestCode);
    if (!delivery?.id) return json({ error: 'Unauthorized.' }, 401);

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return json({ ok: true, connected: false, hasGallery: false, totalCount: 0, videoCount: 0, photos: [], videos: [] });
    }

    const folderId = await resolveDeliveryDriveFolderId(env, session.accessToken, delivery);
    if (!folderId) {
      return json({ ok: true, connected: true, hasGallery: false, totalCount: 0, videoCount: 0, photos: [], videos: [] });
    }

    const videoFoldersPromise = listAllowedDriveVideoFolders(session.accessToken, folderId).catch(() => []);
    const rootVideosPromise = listDriveVideosInFolder(session.accessToken, folderId, '').catch(() => []);

    const allFiles = [];
    let pageToken = '';
    for (let page = 0; page < 20; page += 1) {
      const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
      listUrl.searchParams.set(
        'q',
        `'${folderId}' in parents and trashed = false and (mimeType contains 'image/') and mimeType != 'image/svg+xml'`,
      );
      listUrl.searchParams.set(
        'fields',
        'nextPageToken,files(id,name,mimeType,size,imageMediaMetadata(time,width,height))',
      );
      listUrl.searchParams.set('orderBy', 'name');
      listUrl.searchParams.set('pageSize', '100');
      listUrl.searchParams.set('supportsAllDrives', 'true');
      listUrl.searchParams.set('includeItemsFromAllDrives', 'true');
      if (pageToken) listUrl.searchParams.set('pageToken', pageToken);

      const res = await fetch(listUrl.toString(), {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return json({ ok: true, connected: true, hasGallery: false, totalCount: 0, videoCount: 0, photos: [], videos: [] });
      }
      const batch = Array.isArray(data.files) ? data.files : [];
      allFiles.push(...batch);
      pageToken = String(data.nextPageToken || '').trim();
      if (!pageToken || allFiles.length >= 2000) break;
    }

    const [videoFolders, rootVideos] = await Promise.all([videoFoldersPromise, rootVideosPromise]);
    const subVideoBatches = videoFolders.length > 0
      ? await Promise.all(
          videoFolders.map((vf) => listDriveVideosInFolder(session.accessToken, vf.id, vf.name).catch(() => [])),
        )
      : [];

    const guestSuffix = guestCode ? `&guestCode=${encodeURIComponent(guestCode)}` : '';
    const photos = allFiles
      .filter((f) => f?.id)
      .map((f) => {
        const fid = String(f.id);
        const capturedAt = parseExifDateTimeOriginal(f.imageMediaMetadata?.time);
        const base = `/api/public-drive-file?deliveryId=${encodeURIComponent(delivery.id)}&fileId=${encodeURIComponent(fid)}${guestSuffix}`;
        return {
          id: fid,
          name: String(f.name || 'photo.jpg'),
          size: Number(f.size || 0),
          width: Number(f.imageMediaMetadata?.width || 0),
          height: Number(f.imageMediaMetadata?.height || 0),
          capturedAt,
          thumbUrl: `${base}&variant=thumb&v=2`,
          previewUrl: `${base}&variant=preview&v=2`,
          downloadUrl: `${base}&variant=full&download=1`,
        };
      });

    photos.sort((a, b) => {
      const ta = a.capturedAt ? Date.parse(a.capturedAt) : NaN;
      const tb = b.capturedAt ? Date.parse(b.capturedAt) : NaN;
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });

    const seenVideoIds = new Set();
    const videos = [];
    for (const entry of [...rootVideos, ...subVideoBatches.flat()]) {
      const f = entry?.file;
      if (!f?.id) continue;
      const fid = String(f.id);
      if (seenVideoIds.has(fid)) continue;
      seenVideoIds.add(fid);
      const name = String(f.name || 'video.mp4');
      const durationMs = Number(f.videoMediaMetadata?.durationMillis || 0);
      const base = `/api/public-drive-file?deliveryId=${encodeURIComponent(delivery.id)}&fileId=${encodeURIComponent(fid)}${guestSuffix}`;
      videos.push({
        id: fid,
        name,
        displayName: formatVideoDisplayTitle(name),
        mimeType: normalizeProxyMime(f.mimeType || 'video/mp4'),
        size: Number(f.size || 0),
        width: Number(f.videoMediaMetadata?.width || 0),
        height: Number(f.videoMediaMetadata?.height || 0),
        durationMs: Number.isFinite(durationMs) ? durationMs : 0,
        category: classifyDriveVideo({ name, folderName: entry.folderName, durationMs }),
        folderTag: entry.folderName || '',
        thumbUrl: `${base}&variant=thumb&v=2`,
        streamUrl: `${base}&variant=video`,
        downloadUrl: `${base}&variant=video&download=1`,
      });
    }

    videos.sort((a, b) => {
      if (a.category !== b.category) return a.category === 'full' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });

    return json({
      ok: true,
      connected: true,
      hasGallery: photos.length > 0 || videos.length > 0,
      totalCount: photos.length,
      videoCount: videos.length,
      photos,
      videos,
    });
  } catch (error) {
    return json({ error: publicServerError('public-drive-gallery', error, 'Could not load photo gallery.') }, 500);
  }
}

async function handlePublicDriveFileGet(request, env) {
  try {
    const url = new URL(request.url);
    const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
    const fileId = parseGoogleDriveFolderId(url.searchParams.get('fileId'));
    const guestCode = cleanGuestCode(url.searchParams.get('guestCode') || '');
    const variant = String(url.searchParams.get('variant') || 'thumb').trim().toLowerCase();
    const forceDownload = url.searchParams.get('download') === '1';
    if (!deliveryId || !fileId) return new Response('Invalid request.', { status: 400 });

    const rateBucket = variant === 'video'
      ? 'public-drive-video'
      : (variant === 'full' ? 'public-drive-full' : 'public-drive-file');
    const rateLimitMax = variant === 'video' ? 180 : (variant === 'full' ? 30 : 120);
    const limited = enforceRateLimit(
      request,
      rateBucket,
      { limit: rateLimitMax, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 },
      false,
    );
    if (limited) return limited;

    const delivery = await resolvePublicGalleryDeliveryAccess(request, env, deliveryId, guestCode);
    if (!delivery?.id) return new Response('Unauthorized.', { status: 401 });

    const session = await getValidGoogleDriveSession(env, request.url);
    if (!session.connected || !session.accessToken) {
      return new Response('Gallery unavailable.', { status: 503 });
    }

    const folderId = await resolveDeliveryDriveFolderId(env, session.accessToken, delivery);
    if (!folderId) return new Response('Gallery folder not found.', { status: 404 });

    // Strict IDOR protection: verify requested fileId belongs to this delivery's Drive folder
    // (or a verified video subfolder such as @videos, @videos/full, @videos/clips, @full, @clip).
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,parents,trashed,thumbnailLink,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${session.accessToken}` } },
    );
    if (!metaRes.ok) return new Response('Media not found.', { status: 404 });
    const meta = await metaRes.json().catch(() => null);
    if (!meta?.id || meta.trashed || !Array.isArray(meta.parents)) {
      return new Response('Forbidden.', { status: 403 });
    }

    const isImage = isSafeProxyImageMime(meta.mimeType);
    const isVideo = isSafeProxyVideoMime(meta.mimeType);
    if (!isImage && !isVideo) {
      return new Response('Unsupported media type.', { status: 415 });
    }

    let isAuthorizedParent = meta.parents.includes(folderId);
    if (!isAuthorizedParent && isVideo) {
      const allowedVideoFolders = await listAllowedDriveVideoFolders(session.accessToken, folderId).catch(() => []);
      const allowedSet = new Set(allowedVideoFolders.map((f) => f.id));
      isAuthorizedParent = meta.parents.some((pid) => allowedSet.has(pid));
    }
    if (!isAuthorizedParent) {
      return new Response('Forbidden.', { status: 403 });
    }

    if ((variant === 'thumb' || variant === 'preview') && meta.thumbnailLink) {
      const sizePx = variant === 'preview' ? 2048 : 800;
      const sizedUrl = buildSizedDriveThumbUrl(meta.thumbnailLink, sizePx);
      if (isSafeDriveThumbUrl(sizedUrl)) {
        const thumbRes = await fetch(sizedUrl, {
          headers: { Authorization: `Bearer ${session.accessToken}` },
          redirect: 'manual',
        });
        const thumbMime = normalizeProxyMime(thumbRes.headers.get('Content-Type') || 'image/jpeg');
        if (thumbRes.ok && isSafeProxyImageMime(thumbMime)) {
          return new Response(thumbRes.body, {
            status: 200,
            headers: {
              'Content-Type': thumbMime,
              'Cache-Control': 'private, max-age=86400',
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "default-src 'none'; sandbox",
            },
          });
        }
      }
    }

    if (isVideo) {
      if (variant === 'thumb') {
        return new Response('Thumbnail not ready.', { status: 404 });
      }
      const upstreamHeaders = { Authorization: `Bearer ${session.accessToken}` };
      const rangeHeader = sanitizeHttpRangeHeader(request.headers.get('Range'));
      if (rangeHeader && !forceDownload) {
        upstreamHeaders.Range = rangeHeader;
      }
      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        { headers: upstreamHeaders },
      );
      if (!mediaRes.ok && mediaRes.status !== 206) {
        return new Response('Could not stream video.', { status: mediaRes.status });
      }
      const mediaMime = normalizeProxyMime(mediaRes.headers.get('Content-Type') || meta.mimeType || '');
      if (!isSafeProxyVideoMime(mediaMime)) {
        return new Response('Unsupported media type.', { status: 415 });
      }
      const headers = {
        'Content-Type': mediaMime,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      };
      const contentLength = mediaRes.headers.get('Content-Length');
      const contentRange = mediaRes.headers.get('Content-Range');
      if (contentLength) headers['Content-Length'] = contentLength;
      if (contentRange) headers['Content-Range'] = contentRange;
      if (forceDownload) {
        headers['Content-Disposition'] = `attachment; filename="${sanitizeDownloadFilename(meta.name, 'video.mp4')}"`;
      }
      return new Response(mediaRes.body, { status: mediaRes.status, headers });
    }

    const mediaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${session.accessToken}` } },
    );
    if (!mediaRes.ok) return new Response('Could not read photo.', { status: mediaRes.status });

    const mediaMime = normalizeProxyMime(mediaRes.headers.get('Content-Type') || meta.mimeType || '');
    if (!isSafeProxyImageMime(mediaMime)) {
      return new Response('Unsupported media type.', { status: 415 });
    }
    const headers = {
      'Content-Type': mediaMime,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    };
    if (forceDownload || variant === 'full') {
      headers['Content-Disposition'] = `attachment; filename="${sanitizeDownloadFilename(meta.name)}"`;
    }
    return new Response(mediaRes.body, { status: 200, headers });
  } catch (error) {
    return new Response(publicServerError('public-drive-file', error, 'Could not load photo.'), { status: 500 });
  }
}

async function handleDeliveryWorkspaceStatus(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const deliveryId = String(url.searchParams.get('deliveryId') || '').trim();
  if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);
  try {
    const [printRows, highlightRows, cullRows] = await Promise.all([
      supabaseFetch(
        env,
        `/rest/v1/print_photos?select=id&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=5000`
      ).catch(() => []),
      supabaseFetch(
        env,
        `/rest/v1/delivery_highlights?select=id&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=50`
      ).catch(() => []),
      supabaseFetch(
        env,
        `/rest/v1/cull_sessions?select=id,previews_cleared_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=50`
      ).catch(() => []),
    ]);
    const prints = Array.isArray(printRows) ? printRows : [];
    const highlights = Array.isArray(highlightRows) ? highlightRows : [];
    const sessions = Array.isArray(cullRows) ? cullRows : [];
    const activeEditSessions = sessions.filter((s) => s?.id && !s.previews_cleared_at);
    return json({
      ok: true,
      printPhotoCount: prints.length,
      heroHighlightCount: highlights.length,
      editSessionCount: sessions.length,
      editActiveCacheCount: activeEditSessions.length,
    });
  } catch (error) {
    return json({ error: publicServerError('delivery-workspace-status', error, 'Could not load workspace storage status.') }, 500);
  }
}

async function handleDeliveryWorkspaceCleanup(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const deliveryId = String(body.deliveryId || '').trim();
    const target = String(body.target || 'all').trim().toLowerCase();
    if (!deliveryId) return json({ error: 'Missing deliveryId.' }, 400);
    if (!['print', 'edit', 'all'].includes(target)) {
      return json({ error: 'Invalid cleanup target.' }, 400);
    }

    let clearedPrintPhotos = 0;
    let clearedEditSessions = 0;

    if (target === 'print' || target === 'all') {
      const existingPrints = await supabaseFetch(
        env,
        `/rest/v1/print_photos?select=id&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=5000`
      ).catch(() => []);
      clearedPrintPhotos = Array.isArray(existingPrints) ? existingPrints.length : 0;
      await deleteDeliveryR2Prefix(env, deliveryId);
      await supabaseFetch(env, `/rest/v1/print_photos?delivery_id=eq.${encodeURIComponent(deliveryId)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      await supabaseFetch(env, `/rest/v1/deliveries?id=eq.${encodeURIComponent(deliveryId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ print_submitted_at: null }),
      });
    }

    if (target === 'edit' || target === 'all') {
      const sessions = await supabaseFetch(
        env,
        `/rest/v1/cull_sessions?select=id,previews_cleared_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=50`
      ).catch(() => []);
      const active = (Array.isArray(sessions) ? sessions : []).filter((s) => s?.id && !s.previews_cleared_at);
      const nowIso = new Date().toISOString();
      for (const s of active) {
        await clearCullSessionPreviewsOnly(env, String(s.id), nowIso);
        clearedEditSessions += 1;
      }
    }

    const highlightRows = await supabaseFetch(
      env,
      `/rest/v1/delivery_highlights?select=id&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=50`
    ).catch(() => []);

    return json({
      ok: true,
      clearedPrintPhotos,
      clearedEditSessions,
      heroHighlightCount: Array.isArray(highlightRows) ? highlightRows.length : 0,
    });
  } catch (error) {
    return json({ error: publicServerError('delivery-workspace-cleanup', error, 'Could not clean workspace storage.') }, 500);
  }
}

async function handleCullCleanup(request, env) {
  if (!(await isAuthorizedCullCleanupRequest(request, env))) {
    return json({ error: 'Unauthorized.' }, 401);
  }
  try {
    const body = await request.json().catch(() => ({}));
    const includeOrphans = body?.includeOrphans !== false;
    const result = await runCullR2Cleanup(env, { includeOrphans });
    return json(result);
  } catch (error) {
    return json({ error: publicServerError('cull-cleanup', error, 'Could not run R2 cleanup.') }, 500);
  }
}

async function maybeSweepExpiredCullPreviews(env) {
  if (!env?.PROOFING_BUCKET) return 0;
  const nowMs = Date.now();
  if (nowMs - lastCullSweepAt < CULL_SWEEP_INTERVAL_MS) return 0;
  lastCullSweepAt = nowMs;
  try {
    const result = await runCullR2Cleanup(env, { includeOrphans: false, expiredLimit: 10, nowMs });
    return result.clearedSessions || 0;
  } catch {
    return 0;
  }
}

const CULL_EDIT_RANGE_KEYS = [
  'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'temp', 'tint', 'vibrance', 'saturation', 'texture', 'clarity', 'dehaze'
];
const CULL_EDIT_HSL_KEYS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];

function sanitizeCullEditSettings(raw) {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;

  const out = {};
  if (raw.exposure !== undefined) {
    const exp = Number(raw.exposure);
    if (Number.isFinite(exp)) {
      const clamped = Math.round(Math.min(4, Math.max(-4, exp)) * 100) / 100;
      if (Math.abs(clamped) > 0.0001) out.exposure = clamped;
    }
  }
  if (raw.straighten !== undefined) {
    const ang = Number(raw.straighten);
    if (Number.isFinite(ang)) {
      const clamped = Math.round(Math.min(15, Math.max(-15, ang)) * 10) / 10;
      if (Math.abs(clamped) > 0.0001) out.straighten = clamped;
    }
  }
  for (const key of CULL_EDIT_RANGE_KEYS) {
    if (raw[key] === undefined) continue;
    const val = Number(raw[key]);
    if (!Number.isFinite(val)) continue;
    const clamped = Math.round(Math.min(100, Math.max(-100, val)));
    if (clamped !== 0) out[key] = clamped;
  }
  if (raw.grain !== undefined) {
    const val = Number(raw.grain);
    if (Number.isFinite(val)) {
      const clamped = Math.round(Math.min(100, Math.max(0, val)));
      if (clamped !== 0) out.grain = clamped;
    }
  }
  if (raw.grainSize !== undefined) {
    const val = Number(raw.grainSize);
    if (Number.isFinite(val)) {
      const clamped = Math.round(Math.min(100, Math.max(0, val)));
      if (clamped !== 25) out.grainSize = clamped;
    }
  }
  if (raw.grainRoughness !== undefined) {
    const val = Number(raw.grainRoughness);
    if (Number.isFinite(val)) {
      const clamped = Math.round(Math.min(100, Math.max(0, val)));
      if (clamped !== 50) out.grainRoughness = clamped;
    }
  }
  if (raw.hsl && typeof raw.hsl === 'object' && !Array.isArray(raw.hsl)) {
    const hslOut = {};
    for (const ch of CULL_EDIT_HSL_KEYS) {
      const c = raw.hsl[ch];
      if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
      const h = Number.isFinite(Number(c.h)) ? Math.round(Math.min(100, Math.max(-100, Number(c.h)))) : 0;
      const s = Number.isFinite(Number(c.s)) ? Math.round(Math.min(100, Math.max(-100, Number(c.s)))) : 0;
      const l = Number.isFinite(Number(c.l)) ? Math.round(Math.min(100, Math.max(-100, Number(c.l)))) : 0;
      if (h !== 0 || s !== 0 || l !== 0) hslOut[ch] = { h, s, l };
    }
    if (Object.keys(hslOut).length) out.hsl = hslOut;
  }
  if (raw.colorGrading && typeof raw.colorGrading === 'object' && !Array.isArray(raw.colorGrading)) {
    const cg = raw.colorGrading;
    const cgOut = {};
    let hasActiveZone = false;
    for (const zKey of ['shadows', 'midtones', 'highlights']) {
      const z = cg[zKey];
      if (!z || typeof z !== 'object' || Array.isArray(z)) continue;
      const hRaw = Number(z.h);
      const sRaw = Number(z.s);
      const lRaw = Number(z.l);
      const h = Number.isFinite(hRaw) ? Math.round(((hRaw % 360) + 360) % 360) : 0;
      const s = Number.isFinite(sRaw) ? Math.round(Math.min(100, Math.max(0, sRaw))) : 0;
      const l = Number.isFinite(lRaw) ? Math.round(Math.min(100, Math.max(-100, lRaw))) : 0;
      if (s !== 0 || l !== 0) {
        cgOut[zKey] = { h, s, l };
        hasActiveZone = true;
      }
    }
    if (hasActiveZone) {
      if (cg.blending !== undefined && Number.isFinite(Number(cg.blending))) {
        const b = Math.round(Math.min(100, Math.max(0, Number(cg.blending))));
        if (b !== 50) cgOut.blending = b;
      }
      if (cg.balance !== undefined && Number.isFinite(Number(cg.balance))) {
        const bal = Math.round(Math.min(100, Math.max(-100, Number(cg.balance))));
        if (bal !== 0) cgOut.balance = bal;
      }
      out.colorGrading = cgOut;
    }
  }
  return Object.keys(out).length ? out : null;
}

function serializeCullPhoto(row) {
  const id = String(row.id);
  const r2KeyStr = String(row.r2_key || '');
  const driveFileId = r2KeyStr.startsWith('gdrive:')
    ? r2KeyStr.slice(7)
    : (row.exif?.driveFileId ? String(row.exif.driveFileId) : null);
  const driveFolderId = row.exif?.driveFolderId ? String(row.exif.driveFolderId) : null;
  const hasPreview = Boolean(row.r2_key);
  const vKey = hasPreview ? encodeURIComponent(String(row.r2_key || '').slice(-16)) : '';
  const tKey = row.thumb_r2_key ? encodeURIComponent(String(row.thumb_r2_key).slice(-16)) : vKey;
  const imageUrl = hasPreview ? `/api/cull-photo-image?id=${encodeURIComponent(id)}&v=${vKey}` : null;
  const thumbUrl = hasPreview
    ? (row.thumb_r2_key ? `/api/cull-photo-image?id=${encodeURIComponent(id)}&variant=thumb&v=${tKey}` : imageUrl)
    : null;
  return {
    id,
    session_id: String(row.session_id),
    filename: String(row.filename || ''),
    sort_order: Number(row.sort_order || 0),
    status: String(row.status || 'unflagged'),
    rating: Number(row.rating || 0),
    color_label: row.color_label || null,
    captured_at: row.captured_at || null,
    exif: row.exif || null,
    sharpness: row.sharpness === null || row.sharpness === undefined ? null : Number(row.sharpness),
    bytes: Number(row.bytes || 0),
    edit_settings: row.edit_settings || null,
    hasPreview,
    updated_at: row.updated_at || null,
    driveFileId,
    driveFolderId,
    imageUrl,
    thumbUrl
  };
}

async function loadCullPhotosForSession(env, sessionId) {
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 20;
  const fetchPaged = async (selectCols) => {
    const all = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const batch = await supabaseFetch(
        env,
        `/rest/v1/cull_photos?select=${selectCols}&session_id=eq.${encodeURIComponent(sessionId)}&order=sort_order.asc,filename.asc`,
        { headers: { Range: `${from}-${to}` } }
      );
      const list = Array.isArray(batch) ? batch : [];
      all.push(...list);
      if (list.length < PAGE_SIZE) break;
    }
    return all;
  };
  try {
    const rows = await fetchPaged('id,session_id,filename,r2_key,thumb_r2_key,sort_order,status,rating,color_label,captured_at,exif,sharpness,bytes,edit_settings,updated_at,created_at');
    return { rows, upgradeMigrationMissing: false, editMigrationMissing: false };
  } catch (error) {
    if (!isSchemaError(error)) throw error;
    try {
      const rows = await fetchPaged('id,session_id,filename,r2_key,thumb_r2_key,sort_order,status,rating,color_label,captured_at,exif,sharpness,bytes,updated_at,created_at');
      return { rows, upgradeMigrationMissing: false, editMigrationMissing: true };
    } catch (error2) {
      if (!isSchemaError(error2)) throw error2;
      const rows = await fetchPaged('id,session_id,filename,r2_key,sort_order,status,updated_at,created_at');
      return { rows, upgradeMigrationMissing: true, editMigrationMissing: true };
    }
  }
}

const CULL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCullUuid(value) {
  const s = String(value || '').trim();
  return CULL_UUID_RE.test(s) ? s : null;
}

function normalizeCullSessionRow(s, st = null) {
  const stats = st || { total: 0, picked: 0, rejected: 0, unflagged: 0, previews: 0, bytes: 0 };
  return {
    id: String(s.id),
    title: String(s.title || ''),
    delivery_id: s.delivery_id || null,
    client_id: s.client_id || null,
    invoice_id: s.invoice_id || null,
    event_key: s.event_key || null,
    booking_session_id: s.booking_session_id || null,
    last_filename: s.last_filename || null,
    missing_count: s.missing_count === undefined ? null : Number(s.missing_count || 0),
    previews_expire_at: s.previews_expire_at || null,
    previews_cleared_at: s.previews_cleared_at || null,
    created_at: s.created_at || null,
    updated_at: s.updated_at || null,
    total: Number(stats.total || 0),
    picked: Number(stats.picked || 0),
    rejected: Number(stats.rejected || 0),
    unflagged: Number(stats.unflagged || 0),
    previews: Number(stats.previews || 0),
    bytes: Number(stats.bytes || 0),
    ...(stats.filenames ? { filenames: stats.filenames } : {})
  };
}

async function fetchCullSessionsAndStats(env) {
  let sessions = [];
  let statsBySession = new Map();
  let upgradeMigrationMissing = false;
  let linkMigrationMissing = false;

  const loadStats = async () => {
    const statRows = await supabaseFetch(
      env,
      '/rest/v1/cull_session_stats?select=session_id,total,picked,rejected,unflagged,previews,bytes'
    );
    for (const row of (Array.isArray(statRows) ? statRows : [])) {
      const sid = String(row.session_id || '');
      if (!sid) continue;
      statsBySession.set(sid, {
        total: Number(row.total || 0),
        picked: Number(row.picked || 0),
        rejected: Number(row.rejected || 0),
        unflagged: Number(row.unflagged || 0),
        previews: Number(row.previews || 0),
        bytes: Number(row.bytes || 0)
      });
    }
  };

  try {
    const [sessRows] = await Promise.all([
      supabaseFetch(
        env,
        '/rest/v1/cull_sessions?select=id,title,delivery_id,client_id,invoice_id,event_key,booking_session_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&order=updated_at.desc'
      ),
      loadStats()
    ]);
    sessions = Array.isArray(sessRows) ? sessRows : [];
  } catch (error) {
    if (!isSchemaError(error)) throw error;
    statsBySession = new Map();
    try {
      linkMigrationMissing = true;
      const [sessRows] = await Promise.all([
        supabaseFetch(
          env,
          '/rest/v1/cull_sessions?select=id,title,delivery_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&order=updated_at.desc'
        ),
        loadStats()
      ]);
      sessions = Array.isArray(sessRows) ? sessRows : [];
    } catch (error2) {
      if (!isSchemaError(error2)) throw error2;
      upgradeMigrationMissing = true;
      linkMigrationMissing = true;
      const [sessRows, photoStats] = await Promise.all([
        supabaseFetch(
          env,
          '/rest/v1/cull_sessions?select=id,title,delivery_id,last_filename,created_at,updated_at&order=updated_at.desc'
        ),
        supabaseFetch(env, '/rest/v1/cull_photos?select=session_id,status,filename')
      ]);
      sessions = Array.isArray(sessRows) ? sessRows : [];
      for (const row of (Array.isArray(photoStats) ? photoStats : [])) {
        const sid = String(row.session_id || '');
        if (!sid) continue;
        if (!statsBySession.has(sid)) {
          statsBySession.set(sid, { total: 0, picked: 0, rejected: 0, unflagged: 0, previews: 0, bytes: 0, filenames: [] });
        }
        const st = statsBySession.get(sid);
        st.total += 1;
        st.previews += 1;
        if (row.status === 'picked') st.picked += 1;
        else if (row.status === 'rejected') st.rejected += 1;
        else st.unflagged += 1;
        if (row.filename) st.filenames.push(String(row.filename));
      }
    }
  }

  return {
    items: sessions.map((s) => normalizeCullSessionRow(s, statsBySession.get(String(s.id)))),
    upgradeMigrationMissing,
    linkMigrationMissing
  };
}

async function loadDbCullSessionSummaries(env) {
  try {
    const { items } = await fetchCullSessionsAndStats(env);
    return items.map((s) => ({
      id: s.id,
      title: s.title,
      delivery_id: s.delivery_id,
      client_id: s.client_id,
      invoice_id: s.invoice_id,
      event_key: s.event_key,
      booking_session_id: s.booking_session_id,
      total: s.total,
      picked: s.picked,
      rejected: s.rejected,
      unflagged: s.unflagged,
      updated_at: s.updated_at
    }));
  } catch (error) {
    if (isSchemaError(error)) return [];
    throw error;
  }
}

function buildReadyCullEvents(invoices, deliveries, existingSessions) {
  const existingDeliveryIds = new Set();
  const existingEventSessionKeys = new Set();
  const existingInvoiceSingle = new Set();
  for (const s of (Array.isArray(existingSessions) ? existingSessions : [])) {
    if (s.delivery_id) existingDeliveryIds.add(String(s.delivery_id));
    if (s.event_key) {
      existingEventSessionKeys.add(`${String(s.event_key)}::${String(s.booking_session_id || '')}`);
    }
    if (s.invoice_id && !s.booking_session_id) {
      existingInvoiceSingle.add(String(s.invoice_id));
    }
  }

  const clientDeliveries = (Array.isArray(deliveries) ? deliveries : []).filter((d) => {
    const title = String(d?.client_title || '').trim();
    return Boolean(title);
  });

  const deliveriesByEventKey = new Map();
  const deliveryById = new Map();
  for (const d of clientDeliveries) {
    deliveryById.set(String(d.id), d);
    const ek = String(d.event_key || '').trim();
    if (ek) {
      if (!deliveriesByEventKey.has(ek)) deliveriesByEventKey.set(ek, []);
      deliveriesByEventKey.get(ek).push(d);
    }
  }

  const coveredDeliveryIds = new Set();
  const seenCandidateKeys = new Set();
  const candidates = [];

  for (const inv of (Array.isArray(invoices) ? invoices : [])) {
    const data = (inv?.invoice_data && typeof inv.invoice_data === 'object') ? inv.invoice_data : {};
    const invType = String(inv?.invoice_type || data.invoiceType || '').trim().toLowerCase();
    if (invType === 'vendor') continue;

    const invId = String(inv.id || '').trim();
    const evKey = String(inv.event_key || data.event_key || invId).trim();
    const clientName = String(inv.client_name || data.clientName || 'Untitled Event').trim();
    const clientTitle = String(inv.client_title || data.clientTitle || '').trim();
    const contact = String(inv.client_contact || data.clientContact || '').trim();
    const clientId = normalizeCullUuid(inv.client_id);
    const linkedDeliveries = deliveriesByEventKey.get(evKey) || [];
    const directDelivery = data.delivery_id ? deliveryById.get(String(data.delivery_id)) || null : null;
    if (directDelivery) coveredDeliveryIds.add(String(directDelivery.id));
    for (const d of linkedDeliveries) coveredDeliveryIds.add(String(d.id));

    const bookingSessions = Array.isArray(data.sessions) ? data.sessions.filter((s) => s && (s.id || s.title || s.name || s.date || s.eventDate)) : [];
    if (bookingSessions.length > 0) {
      bookingSessions.forEach((bs, idx) => {
        const bsid = String(bs.id || '').trim();
        const sTitle = String(bs.title || bs.name || `Session ${idx + 1}`).trim();
        const sDate = String(bs.date || bs.eventDate || inv.event_date || '').trim() || null;
        const matchDelivery = linkedDeliveries.find((d) => bsid && String(d.session_id || '') === bsid) || null;
        const compositeKey = `${evKey}::${bsid}`;
        if (seenCandidateKeys.has(compositeKey)) return;
        seenCandidateKeys.add(compositeKey);
        if (existingEventSessionKeys.has(compositeKey)) return;
        if (matchDelivery?.id && existingDeliveryIds.has(String(matchDelivery.id))) return;
        candidates.push({
          key: compositeKey,
          title: `${clientName} · ${sTitle}`,
          client_name: clientName,
          client_title: clientTitle,
          contact,
          event_date: sDate,
          event_key: evKey,
          booking_session_id: bsid || null,
          session_label: sTitle,
          invoice_id: invId || null,
          client_id: clientId,
          delivery_id: matchDelivery?.id ? String(matchDelivery.id) : null
        });
      });
    } else {
      const matchDelivery = directDelivery || linkedDeliveries[0] || null;
      const compositeKey = `${evKey}::`;
      if (seenCandidateKeys.has(compositeKey)) continue;
      seenCandidateKeys.add(compositeKey);
      if (existingEventSessionKeys.has(compositeKey)) continue;
      if (invId && existingInvoiceSingle.has(invId)) continue;
      if (matchDelivery?.id && existingDeliveryIds.has(String(matchDelivery.id))) continue;
      candidates.push({
        key: compositeKey,
        title: String(matchDelivery?.folder_name || clientName).trim(),
        client_name: clientName,
        client_title: clientTitle,
        contact,
        event_date: String(inv.event_date || matchDelivery?.event_date || '').trim() || null,
        event_key: evKey,
        booking_session_id: null,
        session_label: null,
        invoice_id: invId || null,
        client_id: clientId,
        delivery_id: matchDelivery?.id ? String(matchDelivery.id) : null
      });
    }
  }

  for (const d of clientDeliveries) {
    const did = String(d.id || '').trim();
    if (!did || coveredDeliveryIds.has(did) || existingDeliveryIds.has(did)) continue;
    const evKey = String(d.event_key || did).trim();
    const bsid = String(d.session_id || '').trim();
    const compositeKey = `${evKey}::${bsid}`;
    if (seenCandidateKeys.has(compositeKey) || existingEventSessionKeys.has(compositeKey)) continue;
    seenCandidateKeys.add(compositeKey);
    candidates.push({
      key: compositeKey,
      title: String(d.folder_name || d.client_name || 'Untitled Event').trim(),
      client_name: String(d.client_name || '').trim(),
      client_title: String(d.client_title || '').trim(),
      contact: String(d.client_contact || '').trim(),
      event_date: d.event_date || null,
      event_key: evKey,
      booking_session_id: bsid || null,
      session_label: null,
      invoice_id: null,
      client_id: normalizeCullUuid(d.client_id),
      delivery_id: did
    });
  }

  // Sort by proximity to today (Jakarta UTC+7): today/upcoming within 7d first,
  // then recent past within 30d, then later upcoming, then older/no-date.
  const nowJakartaMs = Date.now() + 7 * 3600 * 1000;
  const todayIso = new Date(nowJakartaMs).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);

  const scoreEvent = (ev) => {
    if (!ev.event_date || !/^\d{4}-\d{2}-\d{2}$/.test(ev.event_date)) return 100000;
    const diffDays = Math.round((Date.parse(`${ev.event_date}T00:00:00Z`) - todayMs) / 86400000);
    if (diffDays >= 0 && diffDays <= 7) return diffDays;                  // 0..7 (today / this week)
    if (diffDays < 0 && diffDays >= -30) return 10 + Math.abs(diffDays);  // 11..40 (recent shoots)
    if (diffDays > 7) return 100 + diffDays;                              // upcoming later
    return 1000 + Math.abs(diffDays);                                     // older past
  };

  candidates.sort((a, b) => scoreEvent(a) - scoreEvent(b));
  return candidates.slice(0, 24);
}

async function handleCullSessionsGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    await maybeSweepExpiredCullPreviews(env);

    const deliveriesPromise = supabaseFetch(
      env,
      '/rest/v1/deliveries?select=id,client_id,client_name,client_title,client_contact,folder_name,event_date,event_key,session_id,delivery_done,created_at&order=created_at.desc&limit=120'
    ).catch(() =>
      supabaseFetch(
        env,
        '/rest/v1/deliveries?select=id,folder_name,client_name,event_date&order=created_at.desc&limit=80'
      ).catch(() => [])
    );

    const invoicesPromise = supabaseFetch(
      env,
      '/rest/v1/invoices?select=id,client_id,client_name,client_title,client_contact,event_date,event_key,invoice_data,updated_at&order=updated_at.desc&limit=120'
    ).catch(() => []);

    const [{ items, upgradeMigrationMissing, linkMigrationMissing }, deliveries, invoices] = await Promise.all([
      fetchCullSessionsAndStats(env),
      deliveriesPromise,
      invoicesPromise
    ]);

    const events = (Array.isArray(deliveries) ? deliveries : []).map((d) => ({
      id: String(d.id),
      title: String(d.folder_name || d.client_name || 'Untitled Event').trim(),
      client_name: String(d.client_name || '').trim(),
      event_date: d.event_date || null,
      event_key: d.event_key || null,
      client_id: d.client_id || null
    }));

    const readyEvents = buildReadyCullEvents(invoices, deliveries, items);
    return json({
      ok: true,
      sessions: items,
      events,
      readyEvents,
      upgradeMigrationMissing,
      linkMigrationMissing
    });
  } catch (error) {
    if (isSchemaError(error)) {
      return json({ ok: true, sessions: [], events: [], readyEvents: [], migrationMissing: true });
    }
    return json({ error: publicServerError('cull-sessions', error, 'Could not load culling sessions.') }, 500);
  }
}

async function handleCullSessionCreate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const title = String(body.title || '').trim().slice(0, 180);
    const deliveryId = normalizeCullUuid(body.deliveryId);
    const clientId = normalizeCullUuid(body.clientId);
    const invoiceId = normalizeCullUuid(body.invoiceId);
    const eventKey = String(body.eventKey || '').trim().slice(0, 80) || null;
    const bookingSessionId = String(body.bookingSessionId || '').trim().slice(0, 80) || null;
    if (!title) return json({ error: 'Event name is required.' }, 400);

    // Idempotent check: if a session already exists for this (event_key, booking_session_id)
    // or delivery_id, return it instead of creating a duplicate.
    if (eventKey || deliveryId) {
      try {
        let existingRows = [];
        if (eventKey) {
          const bsidFilter = bookingSessionId
            ? `&booking_session_id=eq.${encodeURIComponent(bookingSessionId)}`
            : '&booking_session_id=is.null';
          existingRows = await supabaseFetch(
            env,
            `/rest/v1/cull_sessions?select=id,title,delivery_id,client_id,invoice_id,event_key,booking_session_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&event_key=eq.${encodeURIComponent(eventKey)}${bsidFilter}&limit=1`
          );
        }
        if ((!Array.isArray(existingRows) || !existingRows.length) && deliveryId) {
          existingRows = await supabaseFetch(
            env,
            `/rest/v1/cull_sessions?select=id,title,delivery_id,client_id,invoice_id,event_key,booking_session_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&delivery_id=eq.${encodeURIComponent(deliveryId)}&limit=1`
          );
        }
        const existing = Array.isArray(existingRows) ? existingRows[0] : existingRows;
        if (existing?.id) {
          if (deliveryId && !existing.delivery_id) {
            await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(existing.id)}`, {
              method: 'PATCH',
              headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ delivery_id: deliveryId, updated_at: new Date().toISOString() })
            }).catch(() => {});
            existing.delivery_id = deliveryId;
          }
          return json({
            ok: true,
            existing: true,
            session: normalizeCullSessionRow(existing)
          });
        }
      } catch (err) {
        if (!isSchemaError(err)) throw err;
      }
    }

    let inserted;
    try {
      const payload = {
        title,
        delivery_id: deliveryId,
        ...(clientId ? { client_id: clientId } : {}),
        ...(invoiceId ? { invoice_id: invoiceId } : {}),
        ...(eventKey ? { event_key: eventKey } : {}),
        ...(bookingSessionId ? { booking_session_id: bookingSessionId } : {})
      };
      inserted = await supabaseFetch(env, '/rest/v1/cull_sessions', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      if (!isSchemaError(err)) throw err;
      inserted = await supabaseFetch(env, '/rest/v1/cull_sessions', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          title,
          delivery_id: deliveryId
        })
      });
    }

    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    return json({
      ok: true,
      session: normalizeCullSessionRow({ ...row, title: row?.title || title })
    });
  } catch (error) {
    return json({ error: publicServerError('cull-sessions-create', error, 'Could not create culling session.') }, 500);
  }
}

async function handleCullSessionDelete(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) return json({ error: 'Missing sessionId.' }, 400);
    await deleteCullSessionR2Prefix(env, sessionId);
    await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' }
    });
    return json({ ok: true });
  } catch (error) {
    return json({ error: publicServerError('cull-sessions-delete', error, 'Could not delete culling session.') }, 500);
  }
}

async function handleCullPhotosGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  const url = new URL(request.url);
  const sessionId = String(url.searchParams.get('sessionId') || '').trim();
  if (!sessionId) return json({ error: 'Missing sessionId.' }, 400);
  try {
    let session = null;
    let upgradeMigrationMissing = false;
    try {
      const sessionRows = await supabaseFetch(
        env,
        `/rest/v1/cull_sessions?select=id,title,delivery_id,client_id,invoice_id,event_key,booking_session_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&id=eq.${encodeURIComponent(sessionId)}&limit=1`
      );
      session = Array.isArray(sessionRows) ? sessionRows[0] : sessionRows;
    } catch (error) {
      if (!isSchemaError(error)) throw error;
      try {
        const sessionRows = await supabaseFetch(
          env,
          `/rest/v1/cull_sessions?select=id,title,delivery_id,last_filename,missing_count,previews_expire_at,previews_cleared_at,created_at,updated_at&id=eq.${encodeURIComponent(sessionId)}&limit=1`
        );
        session = Array.isArray(sessionRows) ? sessionRows[0] : sessionRows;
      } catch (error2) {
        if (!isSchemaError(error2)) throw error2;
        upgradeMigrationMissing = true;
        const sessionRows = await supabaseFetch(
          env,
          `/rest/v1/cull_sessions?select=id,title,delivery_id,last_filename,created_at,updated_at&id=eq.${encodeURIComponent(sessionId)}&limit=1`
        );
        session = Array.isArray(sessionRows) ? sessionRows[0] : sessionRows;
      }
    }
    if (!session?.id) return json({ error: 'Session not found.' }, 404);
    const loaded = await loadCullPhotosForSession(env, session.id);
    if (loaded.upgradeMigrationMissing) upgradeMigrationMissing = true;
    return json({
      ok: true,
      upgradeMigrationMissing,
      editMigrationMissing: Boolean(loaded.editMigrationMissing),
      session: {
        id: String(session.id),
        title: String(session.title || ''),
        delivery_id: session.delivery_id || null,
        client_id: session.client_id || null,
        invoice_id: session.invoice_id || null,
        event_key: session.event_key || null,
        booking_session_id: session.booking_session_id || null,
        last_filename: session.last_filename || null,
        missing_count: session.missing_count === undefined ? null : Number(session.missing_count || 0),
        previews_expire_at: session.previews_expire_at || null,
        previews_cleared_at: session.previews_cleared_at || null,
        updated_at: session.updated_at || null
      },
      photos: loaded.rows.map(serializeCullPhoto)
    });
  } catch (error) {
    return json({ error: publicServerError('cull-photos', error, 'Could not load culling photos.') }, 500);
  }
}

async function handleCullPhotoUpload(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const bucket = requireProofingBucket(env);
    const form = await request.formData();
    const sessionId = String(form.get('sessionId') || '').trim();
    const file = form.get('file');
    const thumbFile = form.get('thumb');
    const filename = cleanPrintPhotoFilename(form.get('filename') || file?.name || 'photo.jpg');
    const sortOrder = Number(form.get('sortOrder') || 0) || 0;
    const capturedAtRaw = String(form.get('capturedAt') || '').trim();
    const capturedAt = capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw)) ? new Date(capturedAtRaw).toISOString() : null;
    const exif = sanitizeCullExif(form.get('exif'));
    const sharpnessRaw = form.get('sharpness');
    const sharpness = sharpnessRaw !== null && sharpnessRaw !== '' && Number.isFinite(Number(sharpnessRaw))
      ? Math.round(Number(sharpnessRaw) * 10) / 10
      : null;

    if (!sessionId || !file || typeof file.arrayBuffer !== 'function') {
      return json({ error: 'Missing sessionId or image file.' }, 400);
    }

    const escapedName = escapePostgrestIlike(filename);
    let existingRows = [];
    try {
      existingRows = await supabaseFetch(
        env,
        `/rest/v1/cull_photos?select=id,session_id,filename,r2_key,thumb_r2_key,sort_order,status,rating,color_label,captured_at,exif,sharpness,bytes,updated_at,created_at&session_id=eq.${encodeURIComponent(sessionId)}&filename=ilike.${encodeURIComponent(escapedName)}&limit=5`
      );
    } catch (dupErr) {
      if (!isSchemaError(dupErr)) throw dupErr;
      existingRows = await supabaseFetch(
        env,
        `/rest/v1/cull_photos?select=id,session_id,filename,r2_key,sort_order,status,updated_at,created_at&session_id=eq.${encodeURIComponent(sessionId)}&filename=ilike.${encodeURIComponent(escapedName)}&limit=5`
      );
    }
    const duplicate = (Array.isArray(existingRows) ? existingRows : []).find(
      (r) => String(r.filename || '').trim().toLowerCase() === filename.trim().toLowerCase()
    );
    if (duplicate && duplicate.r2_key) {
      return json({ ok: true, skipped: true, photo: serializeCullPhoto(duplicate) });
    }

    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) {
      return json({ error: 'Compressed photo must be under 5 MB.' }, 400);
    }
    const contentType = String(file.type || 'image/webp').toLowerCase();
    const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'webp';
    const uid = crypto.randomUUID();
    const safeName = sanitizeR2KeySegment(filename);
    const r2Key = `cull/${sessionId}/${uid}-${safeName}.${ext}`;

    let thumbKey = null;
    let thumbByteLen = 0;
    let thumbBytes = null;
    let thumbContentType = 'image/webp';
    if (thumbFile && typeof thumbFile.arrayBuffer === 'function') {
      const tb = await thumbFile.arrayBuffer();
      if (tb.byteLength > 0 && tb.byteLength <= 512 * 1024) {
        thumbBytes = tb;
        thumbByteLen = tb.byteLength;
        const tType = String(thumbFile.type || 'image/webp').toLowerCase();
        const tExt = tType.includes('jpeg') || tType.includes('jpg') ? 'jpg' : 'webp';
        thumbContentType = tExt === 'jpg' ? 'image/jpeg' : 'image/webp';
        thumbKey = `cull/${sessionId}/t-${uid}-${safeName}.${tExt}`;
      }
    }

    const putOps = [
      bucket.put(r2Key, bytes, {
        httpMetadata: {
          contentType: ext === 'jpg' ? 'image/jpeg' : 'image/webp',
          cacheControl: 'private, max-age=2592000, immutable'
        }
      })
    ];
    if (thumbKey && thumbBytes) {
      putOps.push(
        bucket.put(thumbKey, thumbBytes, {
          httpMetadata: {
            contentType: thumbContentType,
            cacheControl: 'private, max-age=2592000, immutable'
          }
        })
      );
    }
    await Promise.all(putOps);

    const totalBytes = bytes.byteLength + thumbByteLen;
    const nowIso = new Date().toISOString();
    const expireIso = new Date(Date.now() + CULL_PREVIEW_TTL_MS).toISOString();

    const cleanupR2 = async () => {
      const keys = thumbKey ? [r2Key, thumbKey] : [r2Key];
      await bucket.delete(keys).catch(() => {});
    };

    try {
      let row = null;
      // Re-attaching preview to a previously preview-cleared photo row
      if (duplicate && !duplicate.r2_key) {
        const patched = await supabaseFetch(
          env,
          `/rest/v1/cull_photos?id=eq.${encodeURIComponent(duplicate.id)}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              r2_key: r2Key,
              thumb_r2_key: thumbKey,
              captured_at: capturedAt,
              exif,
              sharpness,
              bytes: totalBytes,
              updated_at: nowIso
            })
          }
        );
        row = Array.isArray(patched) ? patched[0] : patched;
      } else {
        try {
          const inserted = await supabaseFetch(env, '/rest/v1/cull_photos', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({
              session_id: sessionId,
              filename,
              r2_key: r2Key,
              thumb_r2_key: thumbKey,
              sort_order: sortOrder,
              status: 'unflagged',
              captured_at: capturedAt,
              exif,
              sharpness,
              bytes: totalBytes
            })
          });
          row = Array.isArray(inserted) ? inserted[0] : inserted;
        } catch (insertErr) {
          // Graceful fallback if Part 20 columns aren't created yet
          if (isSchemaError(insertErr)) {
            if (thumbKey) await bucket.delete(thumbKey).catch(() => {});
            const inserted = await supabaseFetch(env, '/rest/v1/cull_photos', {
              method: 'POST',
              headers: { Prefer: 'return=representation' },
              body: JSON.stringify({
                session_id: sessionId,
                filename,
                r2_key: r2Key,
                sort_order: sortOrder,
                status: 'unflagged'
              })
            });
            row = Array.isArray(inserted) ? inserted[0] : inserted;
          } else {
            throw insertErr;
          }
        }
      }

      await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          updated_at: nowIso,
          previews_expire_at: expireIso,
          previews_cleared_at: null
        })
      }).catch(async (err) => {
        if (isSchemaError(err)) {
          await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ updated_at: nowIso })
          }).catch(() => {});
        }
      });

      return json({ ok: true, photo: serializeCullPhoto(row), previews_expire_at: expireIso });
    } catch (dbErr) {
      await cleanupR2();
      // Handle race-condition unique violation gracefully as skipped duplicate
      if (dbErr?.code === '23505' || String(dbErr?.message || '').toLowerCase().includes('duplicate key')) {
        const retryRows = await supabaseFetch(
          env,
          `/rest/v1/cull_photos?select=id,session_id,filename,r2_key,sort_order,status,updated_at&session_id=eq.${encodeURIComponent(sessionId)}&filename=ilike.${encodeURIComponent(escapedName)}&limit=5`
        ).catch(() => []);
        const found = (Array.isArray(retryRows) ? retryRows : []).find(
          (r) => String(r.filename || '').trim().toLowerCase() === filename.trim().toLowerCase()
        );
        if (found) return json({ ok: true, skipped: true, photo: serializeCullPhoto(found) });
      }
      throw dbErr;
    }
  } catch (error) {
    return json({ error: publicServerError('cull-photo-upload', error, 'Could not upload photo.') }, 500);
  }
}

async function handleCullPhotoStatus(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const photoId = String(body.photoId || '').trim();
    const sessionId = String(body.sessionId || '').trim();
    const lastFilename = typeof body.lastFilename === 'string' ? body.lastFilename.trim() : null;
    if (!photoId) return json({ error: 'Invalid photoId.' }, 400);

    const now = new Date().toISOString();
    const patch = { updated_at: now };

    if (body.status !== undefined) {
      const status = String(body.status || '').trim().toLowerCase();
      if (!['picked', 'rejected', 'unflagged'].includes(status)) {
        return json({ error: 'Invalid status.' }, 400);
      }
      patch.status = status;
    }
    if (body.rating !== undefined) {
      const rating = parseOptionalCullRating(body.rating);
      if (rating === null) return json({ error: 'Rating must be 0–5.' }, 400);
      patch.rating = rating;
    }
    if (body.colorLabel !== undefined) {
      const color = parseOptionalCullColor(body.colorLabel);
      if (color === false) return json({ error: 'Invalid color label.' }, 400);
      patch.color_label = color;
    }
    if (body.editSettings !== undefined) {
      const sanitized = sanitizeCullEditSettings(body.editSettings);
      if (sanitized === false) return json({ error: 'Invalid editSettings payload.' }, 400);
      patch.edit_settings = sanitized;
    }

    if (Object.keys(patch).length === 1) {
      return json({ error: 'Nothing to update.' }, 400);
    }

    try {
      await supabaseFetch(env, `/rest/v1/cull_photos?id=eq.${encodeURIComponent(photoId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(patch)
      });
    } catch (err) {
      if (isSchemaError(err)) {
        if ('edit_settings' in patch) {
          return json({
            error: 'Database update required before saving /edit adjustments.',
            editMigrationMissing: true
          }, 409);
        }
        return json({
          error: 'Database update required before saving ratings and color labels.',
          upgradeMigrationMissing: true
        }, 409);
      }
      throw err;
    }

    if (sessionId) {
      const sessionPatch = { updated_at: now };
      if (lastFilename !== null) sessionPatch.last_filename = lastFilename;
      await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(sessionPatch)
      }).catch(() => {});
    }
    return json({ ok: true, photoId, ...patch });
  } catch (error) {
    return json({ error: publicServerError('cull-photo-status', error, 'Could not update photo.') }, 500);
  }
}

async function handleCullPhotoBatch(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.sessionId || '').trim();
    const photoIds = uniqueIds(body.photoIds).slice(0, 250);
    if (!sessionId || !photoIds.length) {
      return json({ error: 'Missing sessionId or photoIds.' }, 400);
    }

    const now = new Date().toISOString();
    const patch = { updated_at: now };
    if (body.status !== undefined) {
      const status = String(body.status || '').trim().toLowerCase();
      if (!['picked', 'rejected', 'unflagged'].includes(status)) {
        return json({ error: 'Invalid status.' }, 400);
      }
      patch.status = status;
    }
    if (body.rating !== undefined) {
      const rating = parseOptionalCullRating(body.rating);
      if (rating === null) return json({ error: 'Rating must be 0–5.' }, 400);
      patch.rating = rating;
    }
    if (body.colorLabel !== undefined) {
      const color = parseOptionalCullColor(body.colorLabel);
      if (color === false) return json({ error: 'Invalid color label.' }, 400);
      patch.color_label = color;
    }
    if (body.editSettings !== undefined) {
      const sanitized = sanitizeCullEditSettings(body.editSettings);
      if (sanitized === false) return json({ error: 'Invalid editSettings payload.' }, 400);
      patch.edit_settings = sanitized;
    }
    if (Object.keys(patch).length === 1) {
      return json({ error: 'Nothing to update.' }, 400);
    }

    try {
      await supabaseFetch(
        env,
        `/rest/v1/cull_photos?session_id=eq.${encodeURIComponent(sessionId)}&id=in.(${inFilter(photoIds)})`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(patch)
        }
      );
    } catch (err) {
      if (isSchemaError(err)) {
        if ('edit_settings' in patch) {
          return json({
            error: 'Database update required before saving /edit adjustments.',
            editMigrationMissing: true
          }, 409);
        }
        return json({
          error: 'Database update required before saving ratings and color labels.',
          upgradeMigrationMissing: true
        }, 409);
      }
      throw err;
    }

    const sessionPatch = { updated_at: now };
    if (typeof body.lastFilename === 'string' && body.lastFilename.trim()) {
      sessionPatch.last_filename = body.lastFilename.trim();
    }
    await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(sessionPatch)
    }).catch(() => {});

    return json({ ok: true, count: photoIds.length });
  } catch (error) {
    return json({ error: publicServerError('cull-photo-batch', error, 'Could not update photos.') }, 500);
  }
}

async function handleCullSessionUpdate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) return json({ error: 'Missing sessionId.' }, 400);
    const now = new Date().toISOString();

    if (body.clearPreviews) {
      try {
        await clearCullSessionPreviewsOnly(env, sessionId, now);
        return json({ ok: true, previewsCleared: true, previews_cleared_at: now });
      } catch (err) {
        if (!isSchemaError(err)) throw err;
        // Fallback when Part 20 nullable r2_key isn't applied yet
        return json({
          error: 'Database update required before clearing R2 previews while keeping your pick list.',
          upgradeMigrationMissing: true
        }, 409);
      }
    }

    if (body.clearPhotos) {
      await deleteCullSessionR2Prefix(env, sessionId);
      await supabaseFetch(env, `/rest/v1/cull_photos?session_id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' }
      });
      await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          last_filename: null,
          missing_count: 0,
          previews_expire_at: null,
          previews_cleared_at: now,
          updated_at: now
        })
      }).catch(async (err) => {
        if (isSchemaError(err)) {
          await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ last_filename: null, updated_at: now })
          });
        } else {
          throw err;
        }
      });
      return json({ ok: true, cleared: true });
    }

    if (body.extendExpiry) {
      const expireIso = new Date(Date.now() + CULL_PREVIEW_TTL_MS).toISOString();
      await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ previews_expire_at: expireIso, updated_at: now })
      });
      return json({ ok: true, previews_expire_at: expireIso });
    }

    if (body.resetFlags) {
      try {
        await supabaseFetch(env, `/rest/v1/cull_photos?session_id=eq.${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ status: 'unflagged', rating: 0, color_label: null, updated_at: now })
        });
      } catch (err) {
        if (!isSchemaError(err)) throw err;
        await supabaseFetch(env, `/rest/v1/cull_photos?session_id=eq.${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ status: 'unflagged', updated_at: now })
        });
      }
      await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ updated_at: now })
      });
      return json({ ok: true, reset: true });
    }

    const patch = { updated_at: now };
    if (typeof body.lastFilename === 'string') {
      patch.last_filename = body.lastFilename.trim() || null;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      patch.title = body.title.trim().slice(0, 180);
    }
    if (Number.isInteger(Number(body.missingCount)) && Number(body.missingCount) >= 0) {
      patch.missing_count = Number(body.missingCount);
    }
    await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(patch)
    }).catch(async (err) => {
      if (isSchemaError(err) && 'missing_count' in patch) {
        const { missing_count: _ignored, ...safePatch } = patch;
        await supabaseFetch(env, `/rest/v1/cull_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(safePatch)
        });
      } else {
        throw err;
      }
    });
    return json({ ok: true });
  } catch (error) {
    return json({ error: publicServerError('cull-session-update', error, 'Could not update session.') }, 500);
  }
}

async function handleCullPhotoImageGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return new Response('Unauthorized.', { status: 401 });
  try {
    const bucket = requireProofingBucket(env);
    const url = new URL(request.url);
    const id = String(url.searchParams.get('id') || '').trim();
    const variant = String(url.searchParams.get('variant') || '').trim().toLowerCase();
    if (!id) return new Response('Missing id.', { status: 400 });

    let photo = null;
    try {
      const rows = await supabaseFetch(
        env,
        `/rest/v1/cull_photos?select=id,r2_key,thumb_r2_key&id=eq.${encodeURIComponent(id)}&limit=1`
      );
      photo = Array.isArray(rows) ? rows[0] : rows;
    } catch (err) {
      if (!isSchemaError(err)) throw err;
      const rows = await supabaseFetch(
        env,
        `/rest/v1/cull_photos?select=id,r2_key&id=eq.${encodeURIComponent(id)}&limit=1`
      );
      photo = Array.isArray(rows) ? rows[0] : rows;
    }

    const key = variant === 'thumb' ? (photo?.thumb_r2_key || photo?.r2_key) : photo?.r2_key;
    if (!key) return new Response('Preview cleared or not found.', { status: 404 });
    if (String(key).startsWith('gdrive:')) {
      const driveFileId = String(key).slice(7);
      const session = await getValidGoogleDriveSession(env, request.url);
      if (!session.connected || !session.accessToken) {
        return new Response('Google Drive not connected.', { status: 401 });
      }
      const driveVariant = variant === 'thumb' ? 'thumb' : (variant === 'full' ? 'full' : 'preview');
      return await streamGoogleDriveFileResponse(session.accessToken, driveFileId, driveVariant);
    }
    const obj = await bucket.get(key);
    if (!obj) return new Response('Photo not found in storage.', { status: 404 });
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
        'Cache-Control': 'private, max-age=2592000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'"
      }
    });
  } catch (error) {
    return new Response(publicServerError('cull-photo-image', error, 'Could not load image.'), { status: 500 });
  }
}

/**
 * Friendly "page not found" page for unknown URLs.
 *
 * Why this exists in this exact shape:
 *   - The previous build sent every unknown URL to "/" with a 302
 *     redirect. That kept the address bar showing whatever the user
 *     mistyped (`/in`, `/xx`, `/inva`...) which was confusing — the
 *     URL didn't match the page they ended up on.
 *   - We now serve a real 404 so the URL stays as-is and the browser
 *     marks it as an error response. That also tightens the rate
 *     limit story: scanners crawling the URL space hit a 404 wall
 *     plus a 3/min cap (see assetOrFallback), without us also having
 *     to rewrite the URL.
 *   - Visual identity matches the homepage card (same background,
 *     same logo, same hero spacing) so users land on something that
 *     still feels like StarShots.
 *   - Reserved paths (/inv, /l, /admin, /db, /g/<slug>, /<short>) are
 *     handled by their own routes earlier in fetch(); they never
 *     reach this 404 unless the underlying record is missing.
 */
function notFoundPage(path = '') {
  const safePath = escapeHtml(path || '/');
  return `<!DOCTYPE html>
<html class="ss-force-motion" lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow">
  <title>StarShots · Not Found</title>
  <style>${shellStyles()}
    .home-card{width:min(100%,640px);text-align:center;padding:42px 34px;opacity:0;-webkit-transform:translateY(-8px) scale(.992);transform:translateY(-8px) scale(.992);-webkit-transition:opacity 900ms cubic-bezier(.16,1,.3,1),-webkit-transform 900ms cubic-bezier(.16,1,.3,1);transition:opacity 900ms cubic-bezier(.16,1,.3,1),transform 900ms cubic-bezier(.16,1,.3,1)}
    .home-card.is-visible{opacity:1;-webkit-transform:translateY(-20px) scale(1);transform:translateY(-20px) scale(1)}
    .reveal{opacity:0;-webkit-transform:translateY(-10px);transform:translateY(-10px);-webkit-transition:opacity 820ms cubic-bezier(.16,1,.3,1),-webkit-transform 820ms cubic-bezier(.16,1,.3,1);transition:opacity 820ms cubic-bezier(.16,1,.3,1),transform 820ms cubic-bezier(.16,1,.3,1)}
    .reveal.is-visible{opacity:1;-webkit-transform:translateY(0);transform:translateY(0)}
    .stagger-1{-webkit-transition-delay:120ms;transition-delay:120ms}.stagger-2{-webkit-transition-delay:240ms;transition-delay:240ms}.stagger-3{-webkit-transition-delay:360ms;transition-delay:360ms}.stagger-4{-webkit-transition-delay:480ms;transition-delay:480ms}.stagger-5{-webkit-transition-delay:600ms;transition-delay:600ms}.stagger-6{-webkit-transition-delay:720ms;transition-delay:720ms}
    .nf-code{font-family:"Cormorant Garamond","Times New Roman",serif;font-size:clamp(72px,18vw,128px);font-weight:300;line-height:.95;letter-spacing:-.04em;color:var(--ink);margin:0 0 4px}
    .status-pill{display:inline-flex;align-items:center;gap:8px;margin:6px auto 18px;padding:8px 13px;border:1px solid var(--line);border-radius:999px;background:rgba(255,255,255,.42);color:var(--soft);font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
    .nf-path{display:inline-block;margin-top:14px;padding:6px 12px;border:1px solid var(--line);border-radius:999px;background:var(--solid);color:var(--soft);font-size:12px;font-weight:800;letter-spacing:.06em;font-family:ui-monospace,Menlo,Consolas,monospace;max-width:90%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}
    .nf-actions{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:26px}
    .nf-btn{display:inline-flex;align-items:center;gap:8px;padding:13px 22px;border-radius:14px;border:1px solid var(--line);background:var(--solid);color:var(--ink);text-decoration:none;font-size:14px;font-weight:800;letter-spacing:.02em;transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s cubic-bezier(.22,1,.36,1),background .25s cubic-bezier(.22,1,.36,1)}
    .nf-btn.primary{background:var(--ink);color:var(--card);border-color:transparent;box-shadow:0 14px 30px -12px rgba(26,26,26,.45),0 4px 10px -4px rgba(26,26,26,.28)}
    .nf-btn:hover{transform:translateY(-2px)}
    .nf-btn:active{transform:translateY(0) scale(.992)}
    .intro-settled .reveal{transition-delay:0ms!important}
    @media(prefers-color-scheme:dark){.ss-logo-hero{filter:brightness(0) invert(1) sepia(.08) saturate(.7);opacity:.92}}
    @media(prefers-reduced-motion:reduce){html:not(.ss-force-motion) *{-webkit-animation:none!important;animation:none!important;-webkit-transition:none!important;transition:none!important;scroll-behavior:auto!important}html:not(.ss-force-motion) .home-card,html:not(.ss-force-motion) .reveal{opacity:1!important;-webkit-transform:none!important;transform:none!important}}
    @media(max-width:520px){.home-card{padding:32px 22px}.nf-actions{flex-direction:column}.nf-btn{width:100%;justify-content:center}}
  </style>
  ${animateAssets()}
</head>
<body>
  <div class="wrap center">
    <main class="card home-card" role="main">
      <a class="reveal stagger-1" href="/" aria-label="StarShots homepage" style="display:inline-block;text-decoration:none"><img class="ss-logo-hero" src="${LOGO_PATH}" alt="StarShots logo"></a>
      <p class="nf-code reveal stagger-2">404</p>
      <div class="status-pill reveal stagger-3">Page Not Found</div>
      <h1 class="reveal stagger-4">This Page Doesn't Exist</h1>
      <p class="hero-copy reveal stagger-5">The address you tried isn't part of StarShots. Double-check the link or head back to the homepage.</p>
      <p class="reveal stagger-5"><span class="nf-path">${safePath}</span></p>
      <div class="nf-actions reveal stagger-6">
        <a class="nf-btn primary" href="/">Go to Homepage</a>
        <a class="nf-btn" href="https://instagram.com/starshots.id" target="_blank" rel="noopener">@starshots.id</a>
      </div>
    </main>
  </div>
  <script>
    (function(){
      var card=document.querySelector('.home-card');
      var reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches && !document.documentElement.classList.contains('ss-force-motion');
      function show(){
        if(card) card.classList.add('is-visible');
        document.querySelectorAll('.reveal').forEach(function(el){el.classList.add('is-visible');});
        setTimeout(function(){document.body.classList.add('intro-settled');}, reduceMotion?0:1500);
      }
      requestAnimationFrame(function(){requestAnimationFrame(show);});
      setTimeout(show, 1500);
    })();
  </script>
</body>
</html>`;
}

/**
 * Wrap the entry-HTML responses we serve from the Pages asset
 * bundle (and the inline notFoundPage string) with
 * cache headers that force the browser to revalidate every time.
 *
 * Background. The hashed JS/CSS bundles emitted by Vite are
 * content-addressed and can be cached forever — that part is fine.
 * The entry HTML (g/index.html, db/index.html, …) is the index
 * that pins which hashed bundle gets loaded; if a mobile browser
 * keeps a stale entry HTML it will render an old build forever.
 *
 * That is the exact failure mode behind the "Android still shows
 * the old `Hello, Title Name` UI after clearing site data" report
 * for /g/<slug> and /<short>: those routes are served by the same
 * /g/index.html as desktop (this worker rewrites both to /g/), but
 * Pages' default ETag-based revalidation is treated as
 * opportunistic by several Android engines (Firefox Focus and the
 * DuckDuckGo browser in particular), so the old entry sticks
 * around and pulls in stale CSS/JS.
 *
 * Forcing `Cache-Control: no-cache, must-revalidate, max-age=0`
 * on the entry HTML makes every reload hit the origin (or at
 * minimum validate against the ETag), and `Vary: Cookie` keeps
 * admin and public visitors on separate cache entries — the
 * gallery page POSTs an empty-password admin probe with
 * credentials, and the rendered state diverges by cookie. The
 * hashed bundles are unaffected (this only touches `text/html`
 * responses), so the immutable-cache benefit on the heavy assets
 * is preserved.
 */
function withFreshHtmlHeaders(response, options = {}) {
  if (!response) return response;
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/html')) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-cache, must-revalidate, max-age=0');

  if (options.securityHeaders !== false) {
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'SAMEORIGIN');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Strict-Transport-Security', 'max-age=31536000');
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!headers.has('Content-Security-Policy')) {
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
      );
    }
  }

  if (options.varyCookie !== false) {
    const existingVary = headers.get('Vary');
    if (!existingVary) {
      headers.set('Vary', 'Cookie');
    } else if (!/\bcookie\b/i.test(existingVary)) {
      headers.set('Vary', `${existingVary}, Cookie`);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function normalizeInquiryContact(channel, rawValue = '') {
  const mode = String(channel || '').trim().toLowerCase();
  const raw = String(rawValue || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: mode === 'instagram' ? 'Please enter your Instagram username.' : 'Please enter your WhatsApp number.',
    };
  }

  if (mode === 'instagram') {
    let handle = raw
      .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
      .replace(/[/?#].*$/, '')
      .replace(/^@+/, '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(handle) || handle.startsWith('.') || handle.endsWith('.') || handle.includes('..')) {
      return { ok: false, error: 'Please enter a valid Instagram username (letters, numbers, dots, or underscores).' };
    }
    return {
      ok: true,
      channel: 'instagram',
      value: handle,
      display: `@${handle}`,
      url: `https://instagram.com/${handle}`,
    };
  }

  if (mode === 'whatsapp') {
    let digits = raw.replace(/[^\d]/g, '');
    if (digits.startsWith('0')) {
      digits = `62${digits.slice(1)}`;
    }
    if (digits.length < 8 || digits.length > 15) {
      return { ok: false, error: 'Please enter a valid WhatsApp number (8–15 digits).' };
    }
    return {
      ok: true,
      channel: 'whatsapp',
      value: digits,
      display: `+${digits}`,
      url: `https://wa.me/${digits}`,
    };
  }

  return { ok: false, error: 'Please choose WhatsApp or Instagram as your contact method.' };
}

function formatBookingInquiryTelegramMessage({
  name = '',
  occasion = '',
  eventDate = '',
  contactChannel = 'whatsapp',
  contactDisplay = '',
  contactUrl = '',
  notes = '',
  origin = '',
} = {}) {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const channelLabel = contactChannel === 'instagram' ? 'Instagram' : 'WhatsApp';
  const lines = [
    '📩 <b>NEW BOOKING INQUIRY</b>',
    `<b>Name:</b> ${escapeTelegramHtml(name || 'Guest')}`,
    `<b>Occasion:</b> ${escapeTelegramHtml(occasion || 'Session')}`,
  ];
  if (eventDate) lines.push(`<b>Date / Venue:</b> ${escapeTelegramHtml(eventDate)}`);
  if (contactUrl && contactDisplay) {
    lines.push(`<b>${channelLabel}:</b> <a href="${escapeTelegramHtml(contactUrl)}">${escapeTelegramHtml(contactDisplay)}</a>`);
  } else if (contactDisplay) {
    lines.push(`<b>${channelLabel}:</b> ${escapeTelegramHtml(contactDisplay)}`);
  }
  if (notes) lines.push(`<b>Notes:</b> ${escapeTelegramHtml(notes)}`);
  if (cleanOrigin) lines.push(`<b>Admin:</b> ${escapeTelegramHtml(`${cleanOrigin}/db`)}`);
  return lines.join('\n');
}

async function handlePublicInquiryPost(request, env, ctx) {
  const limited = enforceRateLimit(request, 'public-inquiry', {
    limit: 3,
    windowMs: 60 * 60 * 1000,
    blockMs: 60 * 60 * 1000,
  });
  if (limited) return limited;

  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid request payload.' }, 400);
  }

  // Silent bot traps: honeypot field or impossibly fast submission (<1.2s)
  const honeypot = String(body?.website || '').trim();
  const startedAt = Number(body?.startedAt || 0);
  if (honeypot || (Number.isFinite(startedAt) && startedAt > 0 && Date.now() - startedAt < 1200)) {
    return json({ ok: true });
  }

  const name = String(body?.name || '').trim().slice(0, 100);
  const occasion = String(body?.occasion || '').trim().slice(0, 80) || 'Birthday & Family';
  const eventDate = String(body?.eventDate || '').trim().slice(0, 80);
  const notes = String(body?.notes || '').trim().slice(0, 800);

  if (name.length < 2) {
    return json({ ok: false, error: 'Please enter your name.' }, 400);
  }

  const contact = normalizeInquiryContact(body?.contactChannel, body?.contactValue);
  if (!contact.ok) {
    return json({ ok: false, error: contact.error }, 400);
  }

  const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim().slice(0, 64);
  const userAgent = String(request.headers.get('user-agent') || '').trim().slice(0, 240);

  let insertedId = null;
  try {
    const inserted = await supabaseFetch(env, '/rest/v1/booking_inquiries', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        name,
        occasion,
        event_date: eventDate,
        contact_channel: contact.channel,
        contact_value: contact.value,
        notes,
        status: 'new',
        client_ip: clientIp,
        user_agent: userAgent,
      }),
    });
    insertedId = Array.isArray(inserted) ? inserted[0]?.id || null : inserted?.id || null;
  } catch (error) {
    if (isSchemaError(error)) {
      console.warn('[public-inquiry] booking_inquiries table missing; falling back to Telegram only.');
    } else {
      console.error('[public-inquiry] failed to save inquiry:', error?.message || error);
      return json({ ok: false, error: 'Could not save your inquiry right now. Please try again.' }, 500);
    }
  }

  const origin = new URL(request.url).origin;
  const message = formatBookingInquiryTelegramMessage({
    name,
    occasion,
    eventDate,
    contactChannel: contact.channel,
    contactDisplay: contact.display,
    contactUrl: contact.url,
    notes,
    origin,
  });
  scheduleBackgroundTask(ctx, sendTelegramNotification(env, message));

  return json({ ok: true, id: insertedId });
}

const BOOKING_INQUIRY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOOKING_INQUIRY_STATUSES = new Set(['new', 'replied', 'converted', 'spam']);

async function handleAdminBookingInquiriesGet(request, env) {
  if (!(await verifyAdminRequest(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const rows = await supabaseFetch(
      env,
      '/rest/v1/booking_inquiries?select=id,created_at,updated_at,name,occasion,event_date,contact_channel,contact_value,notes,status&order=created_at.desc&limit=200'
    );
    return json({ ok: true, inquiries: Array.isArray(rows) ? rows : [] });
  } catch (error) {
    if (isSchemaError(error)) {
      return json({ ok: true, inquiries: [], fallback: true });
    }
    return json({ error: publicServerError('booking-inquiries-get', error, 'Could not load inquiries.') }, 500);
  }
}

async function handleAdminBookingInquiryStatusUpdate(request, env) {
  if (!(await verifyAdminRequest(request, env))) return json({ error: 'Unauthorized.' }, 401);
  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request payload.' }, 400);
  }
  const id = String(body?.id || '').trim();
  const status = String(body?.status || '').trim().toLowerCase();
  if (!BOOKING_INQUIRY_UUID_RE.test(id)) {
    return json({ error: 'Invalid inquiry id.' }, 400);
  }
  if (!BOOKING_INQUIRY_STATUSES.has(status)) {
    return json({ error: 'Invalid inquiry status.' }, 400);
  }
  try {
    const updated = await supabaseFetch(
      env,
      `/rest/v1/booking_inquiries?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
      }
    );
    const row = Array.isArray(updated) ? updated[0] || null : updated || null;
    if (!row) return json({ error: 'Inquiry not found.' }, 404);
    return json({ ok: true, inquiry: row });
  } catch (error) {
    return json({ error: publicServerError('booking-inquiries-status', error, 'Could not update inquiry.') }, 500);
  }
}

async function handleAdminBookingInquiryDelete(request, env) {
  if (!(await verifyAdminRequest(request, env))) return json({ error: 'Unauthorized.' }, 401);
  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request payload.' }, 400);
  }
  const id = String(body?.id || '').trim();
  if (!BOOKING_INQUIRY_UUID_RE.test(id)) {
    return json({ error: 'Invalid inquiry id.' }, 400);
  }
  try {
    await supabaseFetch(
      env,
      `/rest/v1/booking_inquiries?id=eq.${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    return json({ ok: true, deletedId: id });
  } catch (error) {
    return json({ error: publicServerError('booking-inquiries-delete', error, 'Could not delete inquiry.') }, 500);
  }
}

// ── StarShots Invitations Engine (PR #1 Foundation) ──────────────────────────

function bytesToHexString(bytes) {
  return Array.from(bytes || [], (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashInvitationHostKey(rawKey = '') {
  const clean = String(rawKey || '').trim();
  if (!clean) return '';
  const digest = await sha256Bytes(`ss-inv-host|${clean}`);
  return bytesToHexString(digest);
}

function generateInvitationHostKey() {
  const buf = new Uint8Array(24);
  crypto.getRandomValues(buf);
  return bytesToHexString(buf).slice(0, 32);
}

async function deleteInvitationR2Prefix(env, invitationId) {
  const bucket = env?.PROOFING_BUCKET;
  const cleanId = String(invitationId || '').trim();
  if (!bucket || !cleanId) return;
  const prefix = `invitations/${cleanId}/`;
  let cursor;
  for (let page = 0; page < 10; page += 1) {
    const listed = await bucket.list({ prefix, cursor, limit: 100 });
    const keys = (listed?.objects || []).map((o) => o.key).filter(Boolean);
    if (keys.length) await bucket.delete(keys);
    if (!listed?.truncated || !listed?.cursor) break;
    cursor = listed.cursor;
  }
}

function serializePublicInvitation(row, extras = {}) {
  const mediaList = Array.isArray(row?.media_json) ? row.media_json : [];
  const media = mediaList
    .filter((m) => m && typeof m === 'object' && typeof m.key === 'string' && m.key.startsWith(`invitations/${row.id}/`))
    .map((m) => ({
      kind: String(m.kind || 'hero'),
      width: Number(m.width || 0),
      height: Number(m.height || 0),
      url: `/api/public-invitation-media?id=${encodeURIComponent(row.id)}&key=${encodeURIComponent(m.key)}`,
    }));
  const coverUrl = row.cover_r2_key && String(row.cover_r2_key).startsWith(`invitations/${row.id}/`)
    ? `/api/public-invitation-media?id=${encodeURIComponent(row.id)}&key=${encodeURIComponent(row.cover_r2_key)}`
    : (media[0]?.url || '');

  return {
    id: String(row.id),
    slug: String(row.slug || ''),
    status: String(row.status || 'pending'),
    tier: String(row.tier || 'launch_free'),
    mode: String(row.mode || 'editorial'),
    eventType: String(row.event_type || 'birthday'),
    themeId: String(row.theme_id || 'korean-pastel'),
    hostName: String(row.host_name || ''),
    title: String(row.title || ''),
    subtitle: String(row.subtitle || ''),
    eventDate: row.event_date || '',
    eventTime: String(row.event_time || ''),
    venueName: String(row.venue_name || ''),
    venueAddress: String(row.venue_address || ''),
    mapsUrl: String(row.maps_url || ''),
    content: normalizeInvitationContent(row.content_json),
    coverUrl,
    media,
    deliveryId: row.delivery_id || null,
    galleryUrl: String(extras?.galleryUrl || ''),
    publishedAt: row.published_at || null,
    expiresAt: row.expires_at || null,
  };
}

async function handlePublicInvitationSubmit(request, env, ctx) {
  const limited = enforceRateLimit(request, 'public-invitation-submit', {
    limit: 3,
    windowMs: 60 * 60 * 1000,
    blockMs: 60 * 60 * 1000,
  });
  if (limited) return limited;

  let body = null;
  let uploadedFiles = [];
  const ct = String(request.headers.get('content-type') || '').toLowerCase();
  try {
    if (ct.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawPayload = form.get('payload');
      body = rawPayload ? JSON.parse(String(rawPayload)) : {};
      for (const [fieldName, value] of form.entries()) {
        if (fieldName.startsWith('file') && value && typeof value === 'object' && typeof value.arrayBuffer === 'function') {
          uploadedFiles.push({ fieldName, file: value });
        }
      }
      if (uploadedFiles.length > 4) {
        return json({ ok: false, error: 'Maximum 4 images allowed per invitation.' }, 400);
      }
    } else {
      body = await request.json();
    }
  } catch {
    return json({ ok: false, error: 'Invalid invitation payload.' }, 400);
  }

  // Silent bot traps: honeypot or impossibly fast submission (< 3.5s)
  const honeypot = String(body?.website || '').trim();
  const startedAt = Number(body?.startedAt || 0);
  if (honeypot || (Number.isFinite(startedAt) && startedAt > 0 && Date.now() - startedAt < 3500)) {
    return json({ ok: true, status: 'pending' });
  }

  const hostName = String(body?.hostName || '').trim().slice(0, 100);
  const title = String(body?.title || '').trim().slice(0, 120);
  const subtitle = String(body?.subtitle || '').trim().slice(0, 160);
  const mode = body?.mode === 'poster' ? 'poster' : 'editorial';
  const eventType = INVITATION_EVENT_TYPES.includes(String(body?.eventType || ''))
    ? String(body.eventType)
    : 'birthday';
  const themeId = INVITATION_THEMES.includes(String(body?.themeId || ''))
    ? String(body.themeId)
    : 'korean-pastel';
  const rawDate = String(body?.eventDate || '').trim();
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  const eventTime = String(body?.eventTime || '').trim().slice(0, 60);
  const venueName = String(body?.venueName || '').trim().slice(0, 140);
  const venueAddress = String(body?.venueAddress || '').trim().slice(0, 260);
  const mapsUrl = sanitizeInvitationMapsUrl(body?.mapsUrl || '');
  const content = normalizeInvitationContent(body?.content);
  const isBookedClient = Boolean(body?.isStarShotsClient);

  if (hostName.length < 2) return json({ ok: false, error: 'Please enter your name.' }, 400);
  if (title.length < 2) return json({ ok: false, error: 'Please enter an event title.' }, 400);

  const contact = normalizeInquiryContact(body?.contactChannel || 'whatsapp', body?.contactValue || '');
  if (!contact.ok) return json({ ok: false, error: contact.error }, 400);

  const desiredSlug = normalizeInvitationSlug(body?.slug || title);
  let slug = isValidInvitationSlug(desiredSlug)
    ? desiredSlug
    : normalizeInvitationSlug(`${title}-${Math.random().toString(36).slice(2, 6)}`);
  if (!isValidInvitationSlug(slug)) {
    slug = `event-${Math.random().toString(36).slice(2, 10)}`;
  }

  // Validate uploaded files (magic-byte check + 650 KB cap per file)
  const validatedUploads = [];
  for (const item of uploadedFiles) {
    const ab = await item.file.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > 650 * 1024) {
      return json({ ok: false, error: 'Each image must be 650 KB or smaller.' }, 400);
    }
    const bytes = new Uint8Array(ab);
    const fmt = detectHighlightImageFormat(bytes, item.file.type || '');
    if (!fmt) {
      return json({ ok: false, error: 'Only JPEG, PNG, and WebP images are supported.' }, 400);
    }
    validatedUploads.push({
      kind: mode === 'poster' ? 'poster' : (validatedUploads.length === 0 ? 'hero' : 'gallery'),
      bytes,
      ext: fmt.ext,
      contentType: fmt.contentType,
    });
  }

  // Ensure slug uniqueness (append short random suffix on collision)
  try {
    const existing = await supabaseFetch(
      env,
      `/rest/v1/invitations?select=id&slug=eq.${encodeURIComponent(slug)}&limit=1`,
    );
    if (Array.isArray(existing) && existing.length > 0) {
      slug = `${slug.slice(0, 42)}-${Math.random().toString(36).slice(2, 6)}`;
    }
  } catch (err) {
    if (isSchemaError(err)) {
      return json({ ok: false, error: 'Invitations database migration is not applied yet.' }, 503);
    }
    throw err;
  }

  const hostKey = generateInvitationHostKey();
  const hostAccessHash = await hashInvitationHostKey(hostKey);
  const expiresAt = eventDate
    ? new Date(Date.parse(`${eventDate}T00:00:00Z`) + 90 * 24 * 60 * 60 * 1000).toISOString()
    : new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

  // Mirror lead into booking_inquiries (best-effort)
  let inquiryId = null;
  try {
    const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim().slice(0, 64);
    const userAgent = String(request.headers.get('user-agent') || '').trim().slice(0, 240);
    const inqRows = await supabaseFetch(env, '/rest/v1/booking_inquiries', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        name: hostName,
        occasion: `Invitation (${eventType}) — ${title}`,
        event_date: eventDate || '',
        contact_channel: contact.channel,
        contact_value: contact.value,
        notes: `Requested /i/${slug} (${mode} · ${themeId})${venueName ? ` at ${venueName}` : ''}`,
        status: 'new',
        client_ip: clientIp,
        user_agent: userAgent,
      }),
    });
    inquiryId = Array.isArray(inqRows) ? inqRows[0]?.id || null : inqRows?.id || null;
  } catch {
    // Non-blocking lead mirror
  }

  const inserted = await supabaseFetch(env, '/rest/v1/invitations', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      slug,
      status: 'pending',
      tier: isBookedClient ? 'client_complimentary' : 'launch_free',
      mode,
      event_type: eventType,
      theme_id: themeId,
      host_name: hostName,
      host_contact: contact.value,
      host_contact_channel: contact.channel,
      host_access_hash: hostAccessHash,
      inquiry_id: inquiryId,
      title,
      subtitle,
      event_date: eventDate,
      event_time: eventTime,
      venue_name: venueName,
      venue_address: venueAddress,
      maps_url: mapsUrl,
      content_json: content,
      expires_at: expiresAt,
    }),
  });
  const row = Array.isArray(inserted) ? inserted[0] : inserted;
  if (!row?.id) return json({ ok: false, error: 'Could not save invitation.' }, 500);

  // Upload validated images under isolated `invitations/<id>/` R2 prefix
  const mediaJson = [];
  if (validatedUploads.length > 0 && env?.PROOFING_BUCKET) {
    for (let i = 0; i < validatedUploads.length; i += 1) {
      const up = validatedUploads[i];
      const key = `invitations/${row.id}/${i + 1}-${up.kind}.${up.ext}`;
      await env.PROOFING_BUCKET.put(key, up.bytes, {
        httpMetadata: { contentType: up.contentType },
      });
      mediaJson.push({ key, kind: up.kind, bytes: up.bytes.byteLength });
    }
    const coverKey = mediaJson[0]?.key || '';
    await supabaseFetch(env, `/rest/v1/invitations?id=eq.${encodeURIComponent(row.id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ cover_r2_key: coverKey, media_json: mediaJson }),
    });
  }

  const origin = new URL(request.url).origin;
  const tgMsg = formatInvitationSubmissionTelegramMessage({
    title,
    eventType,
    eventDate: eventDate || '',
    venueName,
    slug,
    mode,
    themeId,
    hostName,
    contactDisplay: contact.display,
    contactUrl: contact.url,
    origin,
  });
  scheduleBackgroundTask(ctx, sendTelegramNotification(env, tgMsg));

  return json({
    ok: true,
    id: row.id,
    slug,
    status: 'pending',
    liveUrl: `${origin}/i/${slug}`,
    hostPortalUrl: `${origin}/i/${slug}/host?k=${hostKey}`,
  });
}

async function handlePublicInvitationGet(request, env) {
  const limited = enforceRateLimit(request, 'public-invitation-get', {
    limit: 120,
    windowMs: 60 * 1000,
    blockMs: 5 * 60 * 1000,
  }, false);
  if (limited) return limited;

  const url = new URL(request.url);
  const slug = normalizeInvitationSlug(url.searchParams.get('slug') || '');
  const guestToken = String(url.searchParams.get('g') || '').trim().slice(0, 64);
  if (!slug) return json({ error: 'Missing invitation slug.' }, 400);

  try {
    const rows = await supabaseFetch(
      env,
      `/rest/v1/invitations?select=*&slug=eq.${encodeURIComponent(slug)}&limit=1`,
    );
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row?.id) return json({ error: 'Invitation not found.' }, 404);

    const isAdmin = await verifyAdminSessionCookie(request, env);
    if (row.status !== 'published' && !isAdmin) {
      return json({ error: 'Invitation is not active yet.' }, 404);
    }

    const [wishesRows, guestRows, deliveryRows] = await Promise.all([
      supabaseFetch(
        env,
        `/rest/v1/invitation_rsvps?select=id,display_name,attendance,wish_message,created_at&invitation_id=eq.${encodeURIComponent(row.id)}&is_hidden=eq.false&order=created_at.desc&limit=80`,
      ).catch(() => []),
      guestToken
        ? supabaseFetch(
            env,
            `/rest/v1/invitation_guests?select=id,honorific,guest_name,max_pax,table_label&invitation_id=eq.${encodeURIComponent(row.id)}&guest_token=eq.${encodeURIComponent(guestToken)}&limit=1`,
          ).catch(() => [])
        : Promise.resolve([]),
      row.delivery_id
        ? supabaseFetch(
            env,
            `/rest/v1/deliveries?select=id,short_code,title&id=eq.${encodeURIComponent(row.delivery_id)}&limit=1`,
          ).catch(() => [])
        : Promise.resolve([]),
    ]);

    const linkedDelivery = Array.isArray(deliveryRows) ? deliveryRows[0] : null;
    const deliveryShortCode = linkedDelivery?.short_code ? cleanShortCode(linkedDelivery.short_code) : '';
    const galleryUrl = deliveryShortCode ? `/${deliveryShortCode}` : '';

    const guestPass = Array.isArray(guestRows) && guestRows[0]?.id
      ? {
          honorific: guestRows[0].honorific || '',
          guestName: guestRows[0].guest_name || '',
          maxPax: Number(guestRows[0].max_pax || 2),
          tableLabel: guestRows[0].table_label || '',
        }
      : null;

    const wishes = (Array.isArray(wishesRows) ? wishesRows : [])
      .filter((w) => String(w.wish_message || '').trim().length > 0)
      .map((w) => ({
        id: w.id,
        displayName: w.display_name,
        attendance: w.attendance,
        message: w.wish_message,
        createdAt: w.created_at,
      }));

    return json({
      ok: true,
      invitation: serializePublicInvitation(row, { galleryUrl }),
      wishes,
      ...(guestPass ? { guestPass } : {}),
    });
  } catch (error) {
    if (isSchemaError(error)) return json({ error: 'Invitation not found.' }, 404);
    return json({ error: publicServerError('public-invitation-get', error, 'Could not load invitation.') }, 500);
  }
}

async function handlePublicInvitationRsvpPost(request, env) {
  const limited = enforceRateLimit(request, 'public-invitation-rsvp', {
    limit: 10,
    windowMs: 60 * 60 * 1000,
    blockMs: 60 * 60 * 1000,
  });
  if (limited) return limited;

  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid RSVP payload.' }, 400);
  }

  // Silent honeypot
  if (String(body?.website || '').trim()) {
    return json({ ok: true });
  }

  const slug = normalizeInvitationSlug(body?.slug || '');
  if (!slug) return json({ ok: false, error: 'Missing invitation slug.' }, 400);

  const rows = await supabaseFetch(
    env,
    `/rest/v1/invitations?select=*&slug=eq.${encodeURIComponent(slug)}&limit=1`,
  );
  const inv = Array.isArray(rows) ? rows[0] : rows;
  if (!inv?.id || inv.status !== 'published') {
    return json({ ok: false, error: 'Invitation is not accepting RSVPs.' }, 404);
  }

  const content = normalizeInvitationContent(inv.content_json);
  if (!content.rsvpEnabled) {
    return json({ ok: false, error: 'RSVP is closed for this event.' }, 400);
  }

  const attendance = String(body?.attendance || '').trim().toLowerCase();
  if (!['yes', 'no', 'maybe'].includes(attendance)) {
    return json({ ok: false, error: 'Please select your attendance.' }, 400);
  }

  const guestToken = String(body?.guestToken || '').trim().slice(0, 64);
  let lockedGuest = null;
  if (guestToken) {
    const gRows = await supabaseFetch(
      env,
      `/rest/v1/invitation_guests?select=*&invitation_id=eq.${encodeURIComponent(inv.id)}&guest_token=eq.${encodeURIComponent(guestToken)}&limit=1`,
    ).catch(() => []);
    lockedGuest = Array.isArray(gRows) ? gRows[0] || null : null;
  }

  const honorific = normalizeHonorific(lockedGuest?.honorific || body?.honorific || '');
  const rawBaseName = formatGuestBaseName(lockedGuest?.guest_name || body?.guestName || '');
  if (rawBaseName.length < 2) {
    return json({ ok: false, error: 'Please enter your name.' }, 400);
  }

  const maxAllowedPax = lockedGuest?.max_pax
    ? Math.max(1, Math.min(20, Number(lockedGuest.max_pax)))
    : Math.max(1, Math.min(10, Number(content.defaultMaxPax || 4)));

  let adultsCount = attendance === 'no' ? 0 : Math.max(1, Math.round(Number(body?.adultsCount ?? 1) || 1));
  let kidsCount = attendance === 'no' || !content.splitAdultsKids
    ? 0
    : Math.max(0, Math.round(Number(body?.kidsCount ?? 0) || 0));

  if (attendance !== 'no' && adultsCount + kidsCount > maxAllowedPax) {
    kidsCount = Math.max(0, Math.min(kidsCount, maxAllowedPax - 1));
    adultsCount = Math.max(1, Math.min(adultsCount, maxAllowedPax - kidsCount));
  }

  const displayName = formatInvitationDisplayName({
    honorific,
    name: rawBaseName,
    adultsCount: attendance === 'no' ? 1 : adultsCount,
    kidsCount: attendance === 'no' ? 0 : kidsCount,
    autoSuffix: attendance !== 'no',
  });

  const guestGroup = sanitizeGuestGroup(lockedGuest?.guest_group || body?.guestGroup || '');
  const wishMessage = content.wishesEnabled
    ? String(body?.wishMessage || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, ' ').trim().slice(0, 400)
    : '';
  const dietaryNote = String(body?.dietaryNote || '').trim().slice(0, 120);

  const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim();
  const ipHash = clientIp ? bytesToHexString(await sha256Bytes(`rsvp|${inv.id}|${clientIp}`)).slice(0, 24) : '';

  const inserted = await supabaseFetch(env, '/rest/v1/invitation_rsvps', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      invitation_id: inv.id,
      honorific,
      guest_name: rawBaseName,
      display_name: displayName,
      guest_group: guestGroup,
      attendance,
      adults_count: adultsCount,
      kids_count: kidsCount,
      wish_message: wishMessage,
      dietary_note: dietaryNote,
      ip_hash: ipHash,
    }),
  });
  const saved = Array.isArray(inserted) ? inserted[0] : inserted;

  return json({
    ok: true,
    rsvp: {
      id: saved?.id || null,
      displayName,
      attendance,
      adultsCount,
      kidsCount,
      totalPax: adultsCount + kidsCount,
      wishMessage,
      createdAt: saved?.created_at || new Date().toISOString(),
    },
  });
}

async function handlePublicInvitationMediaGet(request, env) {
  const url = new URL(request.url);
  const id = String(url.searchParams.get('id') || '').trim();
  const key = String(url.searchParams.get('key') || '').trim();
  if (!id || !key || !key.startsWith(`invitations/${id}/`) || key.includes('..')) {
    return new Response('Forbidden.', { status: 403 });
  }
  if (!env?.PROOFING_BUCKET) return new Response('Storage unavailable.', { status: 503 });

  const rows = await supabaseFetch(
    env,
    `/rest/v1/invitations?select=id,status&id=eq.${encodeURIComponent(id)}&limit=1`,
  ).catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.id) return new Response('Not found.', { status: 404 });

  if (row.status !== 'published') {
    const isAdmin = await verifyAdminSessionCookie(request, env);
    if (!isAdmin) return new Response('Not found.', { status: 404 });
  }

  const obj = await env.PROOFING_BUCKET.get(key);
  if (!obj) return new Response('Not found.', { status: 404 });
  const contentType = normalizeProxyMime(obj.httpMetadata?.contentType || 'image/webp');
  if (!isSafeProxyImageMime(contentType)) {
    return new Response('Unsupported media type.', { status: 415 });
  }
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': row.status === 'published' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

async function verifyHostInvitationAccess(env, slug, rawKey) {
  const cleanSlug = normalizeInvitationSlug(slug);
  const cleanKey = String(rawKey || '').trim();
  if (!cleanSlug || !cleanKey) return null;
  const rows = await supabaseFetch(
    env,
    `/rest/v1/invitations?select=*&slug=eq.${encodeURIComponent(cleanSlug)}&limit=1`,
  );
  const row = Array.isArray(rows) ? rows[0] : rows;
  if (!row?.id || !row.host_access_hash) return null;
  const candidateHash = await hashInvitationHostKey(cleanKey);
  if (!safeEqual(candidateHash, String(row.host_access_hash))) return null;
  return row;
}

async function handleHostInvitationGet(request, env) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';
  const key = url.searchParams.get('k') || request.headers.get('x-host-key') || '';
  try {
    const row = await verifyHostInvitationAccess(env, slug, key);
    if (!row) return json({ error: 'Unauthorized.' }, 401);

    const [rsvps, guests] = await Promise.all([
      supabaseFetch(
        env,
        `/rest/v1/invitation_rsvps?select=id,honorific,guest_name,display_name,guest_group,attendance,adults_count,kids_count,total_pax,wish_message,dietary_note,is_hidden,created_at&invitation_id=eq.${encodeURIComponent(row.id)}&order=created_at.desc&limit=500`,
      ).catch(() => []),
      supabaseFetch(
        env,
        `/rest/v1/invitation_guests?select=id,honorific,guest_name,guest_group,guest_token,max_pax,table_label,checked_in_at,checked_in_pax&invitation_id=eq.${encodeURIComponent(row.id)}&order=created_at.asc&limit=500`,
      ).catch(() => []),
    ]);

    const rsvpList = Array.isArray(rsvps) ? rsvps : [];
    return json({
      ok: true,
      invitation: serializePublicInvitation(row),
      summary: aggregateInvitationRsvps(rsvpList),
      rsvps: rsvpList,
      guests: Array.isArray(guests) ? guests : [],
    });
  } catch (error) {
    return json({ error: publicServerError('host-invitation-get', error, 'Could not load host dashboard.') }, 500);
  }
}

async function handleHostInvitationWishToggle(request, env) {
  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const row = await verifyHostInvitationAccess(env, body?.slug, body?.k);
  if (!row) return json({ error: 'Unauthorized.' }, 401);
  const rsvpId = String(body?.rsvpId || '').trim();
  if (!rsvpId) return json({ error: 'Missing rsvpId.' }, 400);

  await supabaseFetch(
    env,
    `/rest/v1/invitation_rsvps?id=eq.${encodeURIComponent(rsvpId)}&invitation_id=eq.${encodeURIComponent(row.id)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ is_hidden: Boolean(body?.isHidden) }),
    },
  );
  return json({ ok: true });
}

async function handleAdminInvitationsGet(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  try {
    const [rows, rsvpRows] = await Promise.all([
      supabaseFetch(
        env,
        '/rest/v1/invitations?select=*&order=created_at.desc&limit=200',
      ),
      supabaseFetch(
        env,
        '/rest/v1/invitation_rsvps?select=invitation_id,attendance,adults_count,kids_count&limit=2000',
      ).catch(() => []),
    ]);
    const statsByInv = new Map();
    for (const r of (Array.isArray(rsvpRows) ? rsvpRows : [])) {
      const invId = String(r?.invitation_id || '');
      if (!invId) continue;
      const cur = statsByInv.get(invId) || { rsvp_count: 0, total_pax: 0 };
      cur.rsvp_count += 1;
      if (String(r?.attendance || '').toLowerCase() === 'yes') {
        cur.total_pax += Math.max(0, Math.round(Number(r?.adults_count || 0))) + Math.max(0, Math.round(Number(r?.kids_count || 0)));
      }
      statsByInv.set(invId, cur);
    }
    const list = (Array.isArray(rows) ? rows : []).map((row) => {
      const st = statsByInv.get(String(row?.id || '')) || { rsvp_count: 0, total_pax: 0 };
      return { ...row, rsvp_count: st.rsvp_count, total_pax: st.total_pax };
    });
    return json({ ok: true, invitations: list });
  } catch (error) {
    if (isSchemaError(error)) return json({ ok: true, invitations: [], migrationMissing: true });
    return json({ error: publicServerError('admin-invitations-get', error, 'Could not load invitations.') }, 500);
  }
}

async function handleAdminInvitationStatusUpdate(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const id = String(body?.id || '').trim();
  if (!id) return json({ error: 'Missing invitation id.' }, 400);

  const patch = { updated_at: new Date().toISOString() };
  if (body.status !== undefined) {
    const st = String(body.status).trim().toLowerCase();
    if (!['pending', 'published', 'paused', 'archived'].includes(st)) {
      return json({ error: 'Invalid invitation status.' }, 400);
    }
    patch.status = st;
    if (st === 'published') patch.published_at = new Date().toISOString();
  }
  if (body.tier !== undefined) {
    const t = String(body.tier).trim();
    if (['launch_free', 'client_complimentary', 'poster_paid', 'editorial_paid', 'pro_paid'].includes(t)) {
      patch.tier = t;
    }
  }
  if (body.title !== undefined) {
    const cleanTitle = String(body.title || '').trim().slice(0, 120);
    if (cleanTitle.length < 2) return json({ error: 'Event title must be at least 2 characters.' }, 400);
    patch.title = cleanTitle;
  }
  if (body.subtitle !== undefined) {
    patch.subtitle = String(body.subtitle || '').trim().slice(0, 160);
  }
  if (body.eventDate !== undefined) {
    const rawDate = String(body.eventDate || '').trim();
    patch.event_date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  }
  if (body.eventTime !== undefined) {
    patch.event_time = String(body.eventTime || '').trim().slice(0, 60);
  }
  if (body.venueName !== undefined) {
    patch.venue_name = String(body.venueName || '').trim().slice(0, 140);
  }
  if (body.venueAddress !== undefined) {
    patch.venue_address = String(body.venueAddress || '').trim().slice(0, 260);
  }
  if (body.mapsUrl !== undefined) {
    patch.maps_url = sanitizeInvitationMapsUrl(body.mapsUrl || '');
  }
  if (body.themeId !== undefined) {
    const th = String(body.themeId || '').trim();
    if (INVITATION_THEMES.includes(th)) patch.theme_id = th;
  }
  if (body.mode !== undefined) {
    patch.mode = body.mode === 'poster' ? 'poster' : 'editorial';
  }
  if (body.eventType !== undefined) {
    const et = String(body.eventType || '').trim();
    if (INVITATION_EVENT_TYPES.includes(et)) patch.event_type = et;
  }
  if (body.content !== undefined && body.content && typeof body.content === 'object') {
    patch.content_json = normalizeInvitationContent(body.content);
  }
  if (body.clientId !== undefined) patch.client_id = body.clientId || null;
  if (body.deliveryId !== undefined) patch.delivery_id = body.deliveryId || null;

  let regeneratedHostKey = '';
  if (body.regenerateHostKey) {
    regeneratedHostKey = generateInvitationHostKey();
    patch.host_access_hash = await hashInvitationHostKey(regeneratedHostKey);
  }

  const updated = await supabaseFetch(env, `/rest/v1/invitations?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  });
  const row = Array.isArray(updated) ? updated[0] : updated;
  return json({
    ok: true,
    invitation: row || null,
    ...(regeneratedHostKey ? { hostKey: regeneratedHostKey } : {}),
  });
}

async function handleAdminInvitationDelete(request, env) {
  if (!(await verifyAdminSessionCookie(request, env))) return json({ error: 'Unauthorized.' }, 401);
  let body = null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const id = String(body?.id || '').trim();
  if (!id) return json({ error: 'Missing invitation id.' }, 400);

  await deleteInvitationR2Prefix(env, id).catch(() => {});
  await supabaseFetch(env, `/rest/v1/invitations?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  return json({ ok: true });
}

const LEGACY_PAGES_HOST = 'sshots.pages.dev';
const CANONICAL_PRIMARY_ORIGIN = 'https://starshots.id';

function legacyNotFoundResponse() {
  return new Response('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function legacyRedirectResponse(targetUrl) {
  return new Response(null, {
    status: 301,
    headers: {
      Location: targetUrl,
      'Cache-Control': 'public, max-age=3600',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function isLegacyPassthroughPath(pathname = '') {
  if (pathname === '/t' || pathname.startsWith('/t/')) return true;
  if (pathname.startsWith('/assets/')) return true;
  return [
    '/manifest.webmanifest',
    '/sw.js',
    '/pwa-register.js',
    '/favicon.png',
    '/favicon-32.png',
    '/apple-touch-icon.png',
    '/icon-512.png',
    '/icon-maskable-512.png',
  ].includes(pathname);
}

async function handleLegacyPagesDevRequest(request, env, url) {
  if (String(url?.hostname || '').toLowerCase() !== LEGACY_PAGES_HOST) return null;
  const pathname = url.pathname || '/';

  if (isLegacyPassthroughPath(pathname)) return null;

  if (request.method === 'GET' && pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  if (request.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return legacyRedirectResponse(`${CANONICAL_PRIMARY_ORIGIN}/`);
  }

  if (request.method === 'GET') {
    const vaultMatch = pathname.match(/^\/v\/([a-z0-9]{8,24})\/?$/i);
    if (vaultMatch) {
      const limited = enforceRateLimit(request, 'legacy-vault-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
      if (limited) return limited;
      const vaultCode = cleanVaultCode(vaultMatch[1]);
      const client = vaultCode ? await getClientByVaultCode(env, vaultCode) : null;
      if (client) return legacyRedirectResponse(`${CANONICAL_PRIMARY_ORIGIN}/v/${vaultCode}${url.search}`);
      return legacyNotFoundResponse();
    }

    const guestMatch = pathname.match(/^\/s\/([a-z0-9]{8,24})\/?$/i);
    if (guestMatch) {
      const limited = enforceRateLimit(request, 'legacy-guest-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
      if (limited) return limited;
      const guestCode = cleanGuestCode(guestMatch[1]);
      const delivery = guestCode ? await getDeliveryByGuestCode(env, guestCode) : null;
      if (delivery) return legacyRedirectResponse(`${CANONICAL_PRIMARY_ORIGIN}/s/${guestCode}${url.search}`);
      return legacyNotFoundResponse();
    }

    const shortMatch = pathname.match(/^\/([a-z0-9]{7}|[a-z0-9]{12})\/?$/i);
    if (shortMatch) {
      const limited = enforceRateLimit(request, 'legacy-short-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
      if (limited) return limited;
      const shortCode = cleanShortCode(shortMatch[1]);
      const delivery = shortCode ? await getDeliveryByShortCode(env, shortCode) : null;
      if (delivery) return legacyRedirectResponse(`${CANONICAL_PRIMARY_ORIGIN}/${shortCode}${url.search}`);
      return legacyNotFoundResponse();
    }

    const galleryMatch = pathname.match(/^\/g\/([^/]+)\/?$/i);
    if (galleryMatch) {
      const limited = enforceRateLimit(request, 'legacy-gallery-slug', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
      if (limited) return limited;
      const raw = safeDecodePathParam(galleryMatch[1]);
      const shortCode = cleanShortCode(raw);
      const delivery = raw
        ? (shortCode
          ? await getDeliveryByShortCode(env, shortCode)
          : await getLatestDeliveryBySlug(env, normalizeGalleryCode(raw) || cleanSlug(raw)))
        : null;
      if (!shortCode && shouldBlockFolderSlug(delivery)) {
        return legacyNotFoundResponse();
      }
      const canonicalCode = delivery ? explicitShortCode(delivery) : '';
      if (canonicalCode) return legacyRedirectResponse(`${CANONICAL_PRIMARY_ORIGIN}/${canonicalCode}${url.search}`);
      return legacyNotFoundResponse();
    }
  }

  return legacyNotFoundResponse();
}

export {
  escapeTelegramHtml,
  formatPrintSubmitTelegramMessage,
  formatPaymentProofTelegramMessage,
  formatExtraPhotosRequestTelegramMessage,
  normalizeInquiryContact,
  formatBookingInquiryTelegramMessage,
  sendTelegramNotification,
  runCullR2Cleanup,
  isAuthorizedCullCleanupRequest,
  sanitizeCullEditSettings,
};

function serverErrorPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow">
  <title>StarShots · Server Error</title>
  <style>${shellStyles()}
    .home-card{width:min(100%,640px);text-align:center;padding:42px 34px}
    .nf-code{font-family:"Cormorant Garamond","Times New Roman",serif;font-size:clamp(72px,18vw,128px);font-weight:300;line-height:.95;letter-spacing:-.04em;color:var(--ink);margin:0 0 4px}
    .status-pill{display:inline-flex;align-items:center;gap:8px;margin:6px auto 18px;padding:8px 13px;border:1px solid var(--line);border-radius:999px;background:rgba(255,255,255,.42);color:var(--soft);font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
    .nf-actions{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:26px}
    .nf-btn{display:inline-flex;align-items:center;gap:8px;padding:13px 22px;border-radius:14px;border:1px solid var(--line);background:var(--solid);color:var(--ink);text-decoration:none;font-size:14px;font-weight:800;letter-spacing:.02em}
    .nf-btn.primary{background:var(--ink);color:var(--card);border-color:transparent}
  </style>
</head>
<body>
  <div class="wrap center">
    <main class="card home-card" role="main">
      <p class="nf-code">500</p>
      <div class="status-pill">Server Error</div>
      <h1>Something Went Wrong</h1>
      <p class="hero-copy">We could not complete your request right now. Please try again in a moment.</p>
      <div class="nf-actions">
        <a class="nf-btn primary" href="/">Go to Homepage</a>
      </div>
    </main>
  </div>
</body>
</html>`;
}

export default {
  async fetch(request, env, ctx) {
    let url = null;
    try {
      if (request.method === 'OPTIONS') return new Response(null, { headers: responseCorsHeaders(request) });
      url = new URL(request.url);

      const legacyResponse = await handleLegacyPagesDevRequest(request, env, url);
      if (legacyResponse) return legacyResponse;

      if (url.pathname.startsWith('/api/')) {
        const originCheck = validateMutationOrigin(request);
        if (!originCheck.ok) {
          return json({ ok: false, error: originCheck.error }, 403, {}, request);
        }
      }
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/';
        const assetResp = await env.ASSETS.fetch(new Request(assetUrl.toString(), request)).catch(() => null);
        if (assetResp && assetResp.ok) return withFreshHtmlHeaders(assetResp);
        return new Response('Homepage asset unavailable', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
	      // /admin and /invcs were duplicate UI surfaces that we retired
	      // in the unified-frame migration. _redirects sends /admin → /db/
	      // and /invcs → /inv/. We intentionally do NOT short-circuit here
	      // so the static _redirects file owns the behaviour.
	      if (request.method === 'GET' && ['/invs', '/invs/'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/inv/';
        return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
      }
      if (request.method === 'GET' && ['/inv', '/inv/', '/invoice', '/invoice/', '/inv/index.html'].includes(url.pathname)) {
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), {
            status: 404,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' }
          })
        );
      }
      if (request.method === 'GET' && ['/l', '/l/', '/l/index.html'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/l/';
        return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
      }
      if (request.method === 'GET' && ['/t', '/t/', '/t/index.html'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/t/';
        return withFreshHtmlHeaders(
          await env.ASSETS.fetch(new Request(assetUrl.toString(), request)),
          { securityHeaders: false, varyCookie: false }
        );
      }
      if (request.method === 'GET' && ['/cull', '/cull/', '/cull/index.html'].includes(url.pathname)) {
        const redirectUrl = new URL(`/edit/${url.search}`, url.origin);
        return Response.redirect(redirectUrl.toString(), 302);
      }
      if (request.method === 'GET' && ['/edit', '/edit/', '/edit/index.html'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/edit/';
        return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
      }
      if (request.method === 'GET' && ['/db', '/db/', '/db/index.html'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/db/';
        return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
      }
      // /g is an internal asset mount for the delivery SPA, not a
      // public landing page. Delivery links have one canonical public
      // entry point: /<short_code>.
      if (request.method === 'GET' && ['/g', '/g/', '/g/index.html'].includes(url.pathname)) {
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        );
      }
      if (request.method === 'GET' && ['/i', '/i/', '/i/index.html'].includes(url.pathname)) {
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), {
            status: 404,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' }
          })
        );
      }
      if (request.method === 'POST' && url.pathname === '/api/admin-check') return await handleAdminCheck(request, env);
      if (request.method === 'POST' && url.pathname === '/api/invoices-save') return await handleInvoiceSave(request, env);
      if (request.method === 'GET' && url.pathname === '/api/invoices-get') return await handleInvoiceGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-inquiry') return await handlePublicInquiryPost(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/api/booking-inquiries') return await handleAdminBookingInquiriesGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/booking-inquiries-status') return await handleAdminBookingInquiryStatusUpdate(request, env);
      if (request.method === 'POST' && url.pathname === '/api/booking-inquiries-delete') return await handleAdminBookingInquiryDelete(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-invitation-submit') return await handlePublicInvitationSubmit(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/api/public-invitation') return await handlePublicInvitationGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-invitation-rsvp') return await handlePublicInvitationRsvpPost(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-invitation-media') return await handlePublicInvitationMediaGet(request, env);
      if (request.method === 'GET' && url.pathname === '/api/host-invitation') return await handleHostInvitationGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/host-invitation-wish-toggle') return await handleHostInvitationWishToggle(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin-invitations') return await handleAdminInvitationsGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin-invitations-status') return await handleAdminInvitationStatusUpdate(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin-invitations-delete') return await handleAdminInvitationDelete(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-invoice') return await handlePublicInvoiceGet(request, env);
      if (request.method === 'GET' && url.pathname === '/api/print-photos') return await handleAdminPrintPhotosGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/print-photo-upload') return await handleAdminPrintPhotoUpload(request, env);
      if (request.method === 'POST' && url.pathname === '/api/print-settings') return await handleAdminPrintSettings(request, env);
      if (request.method === 'GET' && url.pathname === '/api/print-photo-image') return await handlePrintPhotoImageGet(request, env, false);
      if (request.method === 'GET' && url.pathname === '/api/public-print-photos') return await handlePublicPrintPhotosGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-print-toggle') return await handlePublicPrintToggle(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-print-submit') return await handlePublicPrintSubmit(request, env, ctx);
      if (request.method === 'POST' && url.pathname === '/api/public-print-extra-request') return await handlePublicPrintExtraRequest(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/api/public-print-image') return await handlePrintPhotoImageGet(request, env, true);
      if (request.method === 'GET' && url.pathname === '/api/delivery-highlights') return await handleAdminDeliveryHighlightsGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-highlight-upload') return await handleAdminDeliveryHighlightUpload(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-highlight-from-print') return await handleAdminDeliveryHighlightFromPrint(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-highlights-shuffle-from-print') return await handleAdminDeliveryHighlightsShuffleFromPrint(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-highlight-delete') return await handleAdminDeliveryHighlightDelete(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-highlight-focal') return await handleAdminDeliveryHighlightFocalUpdate(request, env);
      if (request.method === 'GET' && url.pathname === '/api/delivery-highlight-image') return await handleDeliveryHighlightImageGet(request, env, false);
      if (request.method === 'GET' && url.pathname === '/api/public-highlight-image') return await handleDeliveryHighlightImageGet(request, env, true);
      if (request.method === 'GET' && url.pathname === '/api/guest-gallery') return await handleGuestGalleryGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/db-guest-share') return await handleAdminGuestShareUpdate(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-guest-share') return await handlePublicGuestShareUpdate(request, env);
      if (request.method === 'POST' && url.pathname === '/api/db-client-vault') return await handleAdminClientVaultUpdate(request, env);
      if (request.method === 'GET' && url.pathname === '/api/vault') return await handleVaultGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/vault-unlock') return await handleVaultUnlock(request, env);
      if (request.method === 'POST' && url.pathname === '/api/vault-password-change') return await handleVaultPasswordChange(request, env);
      if (request.method === 'GET' && url.pathname === '/api/vault-highlight-image') return await handleVaultHighlightImageGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/invoices-delete') return await handleInvoiceDelete(request, env);
      if (request.method === 'GET' && url.pathname === '/api/packages') return await handlePackagesGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/packages-save') return await handlePackageSave(request, env);
      if (request.method === 'POST' && url.pathname === '/api/packages-delete') return await handlePackageDelete(request, env);
      if (request.method === 'GET' && url.pathname === '/api/cull-sessions') return await handleCullSessionsGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-sessions-create') return await handleCullSessionCreate(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-sessions-delete') return await handleCullSessionDelete(request, env);
      if (request.method === 'GET' && url.pathname === '/api/cull-photos') return await handleCullPhotosGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-photo-upload') return await handleCullPhotoUpload(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-photo-status') return await handleCullPhotoStatus(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-photo-batch') return await handleCullPhotoBatch(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-session-update') return await handleCullSessionUpdate(request, env);
      if (request.method === 'GET' && url.pathname === '/api/cull-photo-image') return await handleCullPhotoImageGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-cleanup') return await handleCullCleanup(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-status') return await handleGoogleDriveStatus(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-auth') return await handleGoogleDriveAuth(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-callback') return await handleGoogleDriveCallback(request, env);
      if (request.method === 'POST' && url.pathname === '/api/google-drive-disconnect') return await handleGoogleDriveDisconnect(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-find-folder') return await handleGoogleDriveFindFolder(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-list-images') return await handleGoogleDriveListImages(request, env);
      if (request.method === 'GET' && url.pathname === '/api/google-drive-file') return await handleGoogleDriveFileGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/cull-import-drive') return await handleCullImportDrive(request, env);
      if (request.method === 'POST' && url.pathname === '/api/google-drive-batch-rename') return await handleGoogleDriveBatchRename(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-drive-gallery') return await handlePublicDriveGalleryGet(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-drive-file') return await handlePublicDriveFileGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/google-drive-sync-folders') return await handleGoogleDriveSyncFolders(request, env);
      if (request.method === 'POST' && url.pathname === '/api/google-drive-upload-photo') return await handleGoogleDriveUploadPhoto(request, env);
      if (request.method === 'GET' && url.pathname === '/api/delivery-workspace-status') return await handleDeliveryWorkspaceStatus(request, env);
      if (request.method === 'POST' && url.pathname === '/api/delivery-workspace-cleanup') return await handleDeliveryWorkspaceCleanup(request, env);
      if (request.method === 'POST' && url.pathname === '/api/save') return await handleSave(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin-open-delivery') return await handleAdminOpenDelivery(request, env);
      if (request.method === 'POST' && url.pathname === '/api/unlock') return await handleUnlock(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-password-change') return await handlePublicPasswordChange(request, env);
      if (request.method === 'GET' && url.pathname === '/api/gallery-session-check') return await handleGallerySessionCheck(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-payment-proofs') return await handlePublicPaymentProofsGet(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public-payment-proof-image') return await handlePublicPaymentProofImageGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/public-payment-proof-delete') return await handlePublicPaymentProofDelete(request, env);
      if (request.method === 'POST' && url.pathname === '/api/payment-proof-submit') return await handlePaymentProofSubmit(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/api/payment-proof-image') return await handlePaymentProofImageGet(request, env);
      if (request.method === 'POST' && url.pathname === '/api/payment-proof-review') return await handlePaymentProofReview(request, env);
      if (request.method === 'POST' && url.pathname === '/api/click') return await handleClick(request, env);
      if (request.method === 'GET' && url.pathname === '/api/open-link') return await handleOpenLink(request, env);
	      if (request.method === 'GET' && url.pathname === '/api/db') return await handleDbSearch(request, env, ctx);
	      if (request.method === 'POST' && url.pathname === '/api/clients-save') return await handleClientSave(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/clients-delete') return await handleClientDelete(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/db-password') return await handleDbPasswordChange(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/db-delete') return await handleDbDelete(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/db-clear-logs') return await handleDbClearLogs(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/db-repair-delivery') return await handleDbRepairDelivery(request, env);
	      if (request.method === 'POST' && url.pathname === '/api/db-update-delivery') return await handleDbUpdateDelivery(request, env);

      if (request.method === 'GET' && ['/invites', '/invites/', '/invite', '/invite/'].includes(url.pathname)) {
        const dest = new URL('/invitations', url.origin);
        dest.search = url.search;
        return Response.redirect(dest.toString(), 301);
      }

      if (request.method === 'GET' && ['/invitations', '/invitations/', '/invitations/index.html'].includes(url.pathname)) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/invitations/';
        return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
      }

      const inviteHostMatch = url.pathname.match(/^\/i\/([a-z0-9][a-z0-9-]{2,48}[a-z0-9])\/host\/?$/i);
      if (request.method === 'GET' && inviteHostMatch) {
        const assetUrl = new URL(request.url);
        assetUrl.pathname = '/i/';
        const res = withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
        const headers = new Headers(res.headers);
        headers.set('X-Robots-Tag', 'noindex, nofollow');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      }

      const invitePageMatch = url.pathname.match(/^\/i\/([a-z0-9][a-z0-9-]{2,48}[a-z0-9])\/?$/i);
      if (request.method === 'GET' && invitePageMatch) {
        const limited = enforceRateLimit(request, 'invite-page', { limit: 60, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 }, false);
        if (limited) return limited;
        const slug = normalizeInvitationSlug(invitePageMatch[1]);
        const rows = slug
          ? await supabaseFetch(
              env,
              `/rest/v1/invitations?select=id,slug,status,title,subtitle,event_date,venue_name,cover_r2_key&slug=eq.${encodeURIComponent(slug)}&limit=1`,
            ).catch(() => [])
          : [];
        const invRow = Array.isArray(rows) ? rows[0] : rows;
        const isAdmin = invRow?.id && invRow.status !== 'published' ? await verifyAdminSessionCookie(request, env) : false;
        if (invRow?.id && (invRow.status === 'published' || isAdmin)) {
          const assetUrl = new URL(request.url);
          assetUrl.pathname = '/i/';
          const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
          let html = await assetRes.text();
          const escAttr = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const ogTitle = escAttr(`${invRow.title || 'StarShots Invitation'} · StarShots`);
          const descParts = [invRow.event_date, invRow.venue_name, invRow.subtitle].filter(Boolean);
          const ogDesc = escAttr(descParts.join(' · ') || 'You are warmly invited — view event details and RSVP');
          const ogImg = invRow.cover_r2_key && String(invRow.cover_r2_key).startsWith(`invitations/${invRow.id}/`)
            ? `${url.origin}/api/public-invitation-media?id=${encodeURIComponent(invRow.id)}&key=${encodeURIComponent(invRow.cover_r2_key)}`
            : `${url.origin}/og-cover.jpg`;
          html = html
            .replace(/<title>[^<]*<\/title>/i, `<title>${ogTitle}</title>`)
            .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/i, `$1${ogTitle}$2`)
            .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/i, `$1${ogDesc}$2`)
            .replace(/(<meta\s+property="og:image"\s+content=")[^"]*(")/i, `$1${escAttr(ogImg)}$2`)
            .replace(/(<meta\s+name="twitter:image"\s+content=")[^"]*(")/i, `$1${escAttr(ogImg)}$2`);
          const res = withFreshHtmlHeaders(new Response(html, {
            status: assetRes.status,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }));
          const headers = new Headers(res.headers);
          headers.set('X-Robots-Tag', 'noindex, nofollow');
          return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
        }
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), {
            status: 404,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' },
          })
        );
      }

      const vaultShareMatch = url.pathname.match(/^\/v\/([a-z0-9]{8,24})\/?$/i);
      if (request.method === 'GET' && vaultShareMatch) {
        const limited = enforceRateLimit(request, 'vault-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
        if (limited) return limited;
        const vaultCode = cleanVaultCode(vaultShareMatch[1]);
        const client = vaultCode ? await getClientByVaultCode(env, vaultCode) : null;
        if (client) {
          const assetUrl = new URL(request.url);
          assetUrl.pathname = '/g/';
          const res = withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
          const headers = new Headers(res.headers);
          headers.set('X-Robots-Tag', 'noindex, nofollow');
          return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
        }
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), {
            status: 404,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'X-Robots-Tag': 'noindex, nofollow'
            }
          })
        );
      }

      const guestShareMatch = url.pathname.match(/^\/s\/([a-z0-9]{8,24})\/?$/i);
      if (request.method === 'GET' && guestShareMatch) {
        const limited = enforceRateLimit(request, 'guest-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
        if (limited) return limited;
        const guestCode = cleanGuestCode(guestShareMatch[1]);
        const delivery = guestCode ? await getDeliveryByGuestCode(env, guestCode) : null;
        if (delivery) {
          const assetUrl = new URL(request.url);
          assetUrl.pathname = '/g/';
          return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
        }
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        );
      }

      const shortAliasMatch = url.pathname.match(/^\/([a-z0-9]{7}|[a-z0-9]{12})\/?$/i);
      if (request.method === 'GET' && shortAliasMatch) {
        const limited = enforceRateLimit(request, 'short-alias', { limit: 40, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
        if (limited) return limited;
        const shortCode = cleanShortCode(shortAliasMatch[1]);
        const delivery = shortCode ? await getDeliveryByShortCode(env, shortCode) : null;
        if (delivery) {
          const adminView = await verifyAdminSessionCookie(request, env);
          await insertLog(env, request, delivery.id, adminView ? 'admin_page_view' : 'page_view');
          const assetUrl = new URL(request.url);
          assetUrl.pathname = '/g/';
          return withFreshHtmlHeaders(await env.ASSETS.fetch(new Request(assetUrl.toString(), request)));
        }
        // Unknown short code: serve a real 404 so the address bar
        // keeps the URL the visitor typed (a 302 to "/" hid that)
        // and the browser marks the response as an error. Bots
        // walking the short-code space hit both this 404 and the
        // 40/min rate limit we already consumed above.
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        );
      }

      const galleryMatch = url.pathname.match(/^\/g\/([^/]+)\/?$/i);
      if (request.method === 'GET' && galleryMatch) {
        const limited = enforceRateLimit(request, 'gallery-slug', { limit: 60, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
        if (limited) return limited;
        const raw = safeDecodePathParam(galleryMatch[1]);
        const shortCode = cleanShortCode(raw);
        const delivery = raw
          ? (shortCode
            ? await getDeliveryByShortCode(env, shortCode)
            : await getLatestDeliveryBySlug(env, normalizeGalleryCode(raw) || cleanSlug(raw)))
          : null;
        if (!shortCode && shouldBlockFolderSlug(delivery)) {
          // Keep the existing privacy rule for admin-only folder slugs,
          // while allowing canonical /g/<shortCode> links to redirect to /<shortCode>.
          return withFreshHtmlHeaders(
            new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
          );
        }
        const canonicalCode = delivery ? explicitShortCode(delivery) : '';
        if (canonicalCode) return Response.redirect(`${url.origin}/${canonicalCode}`, 301);
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        );
      }

      const oldDeliveryMatch = url.pathname.match(/^\/l\/([^/]+)\/?$/i);
      if (request.method === 'GET' && oldDeliveryMatch) {
        const limited = enforceRateLimit(request, 'gallery-slug', { limit: 60, windowMs: 60 * 1000, blockMs: 10 * 60 * 1000 }, false);
        if (limited) return limited;
        const raw = safeDecodePathParam(oldDeliveryMatch[1]);
        const delivery = raw ? await getLatestDeliveryBySlug(env, normalizeGalleryCode(raw) || cleanSlug(raw)) : null;
        if (shouldBlockFolderSlug(delivery)) {
          return withFreshHtmlHeaders(
            new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
          );
        }
        const canonicalCode = delivery ? explicitShortCode(delivery) : '';
        if (canonicalCode) return Response.redirect(`${url.origin}/${canonicalCode}`, 301);
        return withFreshHtmlHeaders(
          new Response(notFoundPage(url.pathname), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        );
      }
      if (url.pathname.startsWith('/api/')) {
        return json({ error: 'Not found.' }, 404, {}, request);
      }

      return await assetOrFallback(request, env);
    } catch (error) {
      if (url?.pathname?.startsWith('/api/')) {
        if (error?.supabase) {
          return json({ error: publicServerError(`${url.pathname} supabase`, error, 'Server error. Please try again later.') }, 500, {}, request);
        }
        return json({ error: publicServerError('api-fetch', error, 'Server error.') }, 500, {}, request);
      }
      publicServerError('page-fetch', error, 'Server error.');
      return withFreshHtmlHeaders(
        new Response(serverErrorPage(), { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
      );
    }
  }
};

/**
 * Catch-all asset handler with a real 404 for unknown HTML pages.
 *
 * Behaviour:
 *   - Hands every unrouted request to env.ASSETS.fetch(...).
 *   - If the asset exists (any 2xx/3xx, or a 404 from a non-HTML
 *     request like `/missing.png`), pass it through unchanged. We
 *     never want to upgrade an <img> 404 to an HTML page.
 *   - If the asset is missing AND the visitor is asking for a page
 *     (Accept header includes text/html on a GET — true for every
 *     address-bar navigation), rate-limit the IP+scope
 *     'unknown-path', then serve a styled 404 (notFoundPage).
 *     The address bar keeps the URL the visitor typed (a redirect
 *     hid that and made `/in` show the homepage), and the browser
 *     sees a real 404 status.
 *   - Reserved paths (/, /admin, /db, /inv, /l, /g/<slug>, /<short>)
 *     are handled earlier in fetch() and never reach this code, so
 *     a legitimate visit there is never counted against this scope.
 *   - All other 404s (POST/PUT, fetch()/XHR without an explicit
 *     text/html Accept, missing /foo.png, missing /api/whatever)
 *     get the original 404 untouched.
 *
 * Rate limit: 3 attempts per minute, then block the IP for 5 min.
 * Tight on purpose — typing a wrong URL more than three times in a
 * minute is almost always a script walking the URL space looking
 * for short codes. Legitimate visitors rarely fat-finger that fast,
 * and if they do the existing-route limits (40/min on /<short>,
 * 60/min on /g/<slug>) stay generous because reserved paths never
 * spend this scope's budget.
 */
async function assetOrFallback(request, env) {
  const response = await env.ASSETS.fetch(request);
  if (response.status !== 404) return response;
  if (request.method !== 'GET') return response;

  const accept = request.headers.get('accept') || '';
  // Only synthesize an HTML 404 when the visitor is clearly asking
  // for a page. A bare `Accept: */*` or empty (typical of fetch()
  // and XHR without an explicit Accept) keeps the original 404 —
  // turning a missing JSON or image into HTML would be worse.
  if (!accept.includes('text/html')) return response;

  const limited = enforceRateLimit(
    request,
    'unknown-path',
    { limit: 3, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 },
    false
  );
  if (limited) return limited;

  const url = new URL(request.url);
  return withFreshHtmlHeaders(
    new Response(notFoundPage(url.pathname), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    }),
  );
}
