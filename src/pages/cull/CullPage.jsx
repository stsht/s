import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzePrintPhotoSequence,
  buildSolidExplorerBatches,
  sortPrintPhotos,
  stripFileExtension,
} from '../../utils/printSelection.js';
import { notifyDbRefresh } from '../../utils/dbSync.js';
import {
  COLOR_LABELS,
  CULL_FILE_ACCEPT,
  SOFT_SHARPNESS_THRESHOLD,
  buildBurstMap,
  buildCullCsv,
  buildXmpZipBlob,
  cleanCullFilename,
  collectDroppedFiles,
  daysUntilExpiry,
  formatBytes,
  formatExifSummary,
  isSupportedCullFile,
  processCullUploadFile,
  CULL_ZOOM_LEVELS,
  clampCullZoom,
  getNextCullZoomScale,
  rotateCullAngle,
} from '../../utils/cullMedia.js';

const THEME_STORAGE_KEY = 'starshots_cull_theme';
const AUTO_NEXT_STORAGE_KEY = 'starshots_cull_auto_next';
const FILMSTRIP_STORAGE_KEY = 'starshots_cull_filmstrip';
const EXIF_STORAGE_KEY = 'starshots_cull_exif';
const UPLOAD_CONCURRENCY = 4;
const MAX_UNDO_HISTORY = 100;

function Icon({ name, size = 16 }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  };
  switch (name) {
    case 'sun':
      return <svg {...props}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>;
    case 'moon':
      return <svg {...props}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>;
    case 'plus':
      return <svg {...props}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;
    case 'back':
      return <svg {...props}><polyline points="15 18 9 12 15 6" /></svg>;
    case 'next':
      return <svg {...props}><polyline points="9 18 15 12 9 6" /></svg>;
    case 'upload':
      return <svg {...props}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>;
    case 'folder':
      return <svg {...props}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>;
    case 'copy':
      return <svg {...props}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
    case 'download':
      return <svg {...props}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>;
    case 'check':
      return <svg {...props}><polyline points="20 6 9 17 4 12" /></svg>;
    case 'x':
      return <svg {...props}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>;
    case 'trash':
      return <svg {...props}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>;
    case 'zoom':
      return <svg {...props}><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" /></svg>;
    case 'grid':
      return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>;
    case 'single':
      return <svg {...props}><rect x="3" y="4" width="18" height="16" rx="2" /></svg>;
    case 'compare':
      return <svg {...props}><rect x="2" y="4" width="8.5" height="16" rx="1.5" /><rect x="13.5" y="4" width="8.5" height="16" rx="1.5" /></svg>;
    case 'undo':
      return <svg {...props}><polyline points="9 14 4 9 9 4" /><path d="M20 20v-7a4 4 0 0 0-4-4H4" /></svg>;
    case 'star':
      return <svg {...props} fill="currentColor" strokeWidth={1.6}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>;
    case 'star-outline':
      return <svg {...props} strokeWidth={1.8}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>;
    case 'film':
      return <svg {...props}><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="7" y1="5" x2="7" y2="19" /><line x1="17" y1="5" x2="17" y2="19" /></svg>;
    case 'layers':
      return <svg {...props}><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 17 12 22 22 17" /><polyline points="2 12 12 17 22 12" /></svg>;
    case 'help':
      return <svg {...props}><circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>;
    case 'refresh':
      return <svg {...props}><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>;
    case 'info':
      return <svg {...props}><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>;
    default:
      return null;
  }
}

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {}
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getStoredBool(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    if (saved === '0') return false;
    if (saved === '1') return true;
  } catch {}
  return fallback;
}

async function copyText(text) {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function summarizeSessionSequence(filenames = []) {
  if (!filenames.length) return { missingCount: 0, groups: [] };
  const fakePhotos = filenames.map((fn, idx) => ({ id: String(idx), filename: fn }));
  const groups = analyzePrintPhotoSequence(fakePhotos);
  const missingCount = groups.reduce((acc, g) => acc + Number(g.missingCount || 0), 0);
  return { missingCount, groups };
}

function colorHex(key) {
  return COLOR_LABELS.find((c) => c.key === key)?.hex || null;
}

function matchesPhotoFilters(photo, { filter, minRating, colorFilter, softOnly }) {
  const status = photo.status || 'unflagged';
  if (filter !== 'all' && status !== filter) return false;
  if (minRating > 0 && Number(photo.rating || 0) < minRating) return false;
  if (colorFilter && photo.color_label !== colorFilter) return false;
  if (softOnly && !(photo.sharpness !== null && photo.sharpness !== undefined && photo.sharpness < SOFT_SHARPNESS_THRESHOLD)) {
    return false;
  }
  return true;
}

function formatReadyDateBadge(iso) {
  const raw = String(iso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const nowJakarta = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const diffDays = Math.round((Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${nowJakarta}T00:00:00Z`)) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  if (diffDays > 1 && diffDays <= 14) return `In ${diffDays}d`;
  if (diffDays < -1 && diffDays >= -14) return `${Math.abs(diffDays)}d ago`;
  try {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(`${raw}T00:00:00Z`));
  } catch {
    return raw;
  }
}

function buildDeliveryLinkHref(session) {
  if (!session || session.delivery_id) return '';
  if (!session.event_key && !session.invoice_id && !session.client_id) return '';
  const params = new URLSearchParams();
  if (session.client_title) params.set('title', session.client_title);
  if (session.client_name) params.set('name', session.client_name);
  else if (session.title) params.set('name', session.title);
  if (session.contact) params.set('contact', session.contact);
  if (session.event_date) params.set('eventDate', session.event_date);
  if (session.event_key) params.set('eventKey', session.event_key);
  if (session.invoice_id) params.set('invoiceId', session.invoice_id);
  if (session.client_id) params.set('clientId', session.client_id);
  if (session.booking_session_id) params.set('sessionId', session.booking_session_id);
  const qs = params.toString();
  return qs ? `/l/?${qs}` : '/l/';
}

export function CullPage() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [sessions, setSessions] = useState([]);
  const [dbEvents, setDbEvents] = useState([]);
  const [readyEvents, setReadyEvents] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [upgradeMigrationMissing, setUpgradeMigrationMissing] = useState(false);
  const [linkMigrationMissing, setLinkMigrationMissing] = useState(false);
  const deepLinkHandledRef = useRef(false);
  const [error, setError] = useState('');

  // Create session modal (kept intact as requested)
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [creating, setCreating] = useState(false);

  // Active session state
  const [activeSession, setActiveSession] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);

  // Filters & sorting
  const [filter, setFilter] = useState('all'); // 'all' | 'unflagged' | 'picked' | 'rejected'
  const [minRating, setMinRating] = useState(0); // 0 | 3 | 4 | 5
  const [colorFilter, setColorFilter] = useState(''); // '' | color key
  const [softOnly, setSoftOnly] = useState(false);
  const [sortBy, setSortBy] = useState('filename'); // 'filename' | 'captured' | 'rating' | 'sharpness'

  // View & workflow modes
  const [viewMode, setViewMode] = useState('single'); // 'single' | 'compare' | 'grid'
  const [autoNext, setAutoNext] = useState(() => getStoredBool(AUTO_NEXT_STORAGE_KEY, true));
  const [showFilmstrip, setShowFilmstrip] = useState(() => getStoredBool(FILMSTRIP_STORAGE_KEY, true));
  const [showExif, setShowExif] = useState(() => getStoredBool(EXIF_STORAGE_KEY, true));
  const [currentPhotoId, setCurrentPhotoId] = useState(null);
  const [compareRightId, setCompareRightId] = useState(null);
  const [showLog, setShowLog] = useState(false);

  // Multi-level zoom & pan (Single + Compare with Sync Pan Lock)
  const [zoomScale, setZoomScale] = useState(1);
  const zoomed = zoomScale > 1.01;
  const [zoomOrigin, setZoomOrigin] = useState({ x: 50, y: 50 });
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [panOffsetB, setPanOffsetB] = useState({ x: 0, y: 0 });
  const [syncPanLock, setSyncPanLock] = useState(true);
  const panDragRef = useRef(null);
  const pinchRef = useRef(null);
  const lastTapRef = useRef(0);

  // Grid multi-select
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const lastGridClickIdRef = useRef(null);

  // Sync, undo/redo & feedback
  const [pendingSync, setPendingSync] = useState(0);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [rotations, setRotations] = useState({});
  const [fullBleed, setFullBleed] = useState(false);
  const [cleaningR2, setCleaningR2] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimerRef = useRef(null);
  const photoSeqRef = useRef(new Map());
  const reviewTicksRef = useRef([]);
  const [velocityPerHour, setVelocityPerHour] = useState(null);

  // Upload state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadNotice, setUploadNotice] = useState('');
  const [failedUploads, setFailedUploads] = useState([]);
  const [showFailedList, setShowFailedList] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const uploadAbortRef = useRef(false);
  const dragDepthRef = useRef(0);

  // Modals
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState('picked');
  const [copiedKey, setCopiedKey] = useState('');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [confirmModal, setConfirmModal] = useState(null); // { type: 'delete-session' | 'clear-r2', session, mode, input }
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Touch & refs
  const touchStartRef = useRef(null);
  const bookmarkTimerRef = useRef(null);
  const filmstripActiveRef = useRef(null);

  const showToast = useCallback((msg) => {
    if (!msg) return;
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2000);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.cullTheme = theme;
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem(AUTO_NEXT_STORAGE_KEY, autoNext ? '1' : '0'); } catch {}
  }, [autoNext]);

  useEffect(() => {
    try { localStorage.setItem(FILMSTRIP_STORAGE_KEY, showFilmstrip ? '1' : '0'); } catch {}
  }, [showFilmstrip]);

  useEffect(() => {
    try { localStorage.setItem(EXIF_STORAGE_KEY, showExif ? '1' : '0'); } catch {}
  }, [showExif]);

  // Warn before accidentally closing/refreshing mid-upload
  useEffect(() => {
    if (!uploading) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [uploading]);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    setError('');
    try {
      const res = await fetch('/api/cull-sessions', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load culling sessions.');
      const nextSessions = Array.isArray(data.sessions) ? data.sessions : [];
      setSessions(nextSessions);
      setDbEvents(Array.isArray(data.events) ? data.events : []);
      setReadyEvents(Array.isArray(data.readyEvents) ? data.readyEvents : []);
      setMigrationMissing(!!data.migrationMissing);
      setUpgradeMigrationMissing(!!data.upgradeMigrationMissing);
      setLinkMigrationMissing(!!data.linkMigrationMissing);
      return nextSessions;
    } catch (err) {
      setError(err?.message || 'Could not load culling sessions.');
      return [];
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  const resetZoom = useCallback(() => {
    setZoomScale(1);
    setZoomOrigin({ x: 50, y: 50 });
    setPanOffset({ x: 0, y: 0 });
    setPanOffsetB({ x: 0, y: 0 });
  }, []);

  const setZoomLevel = useCallback((nextScale, origin = null) => {
    const clamped = clampCullZoom(nextScale);
    setZoomScale(clamped);
    if (clamped <= 1.01) {
      setZoomOrigin({ x: 50, y: 50 });
      setPanOffset({ x: 0, y: 0 });
      setPanOffsetB({ x: 0, y: 0 });
    } else if (origin) {
      setZoomOrigin(origin);
    }
  }, []);

  const openSession = useCallback(async (session) => {
    if (!session?.id) return;
    setActiveSession(session);
    setLoadingPhotos(true);
    setFilter('all');
    setMinRating(0);
    setColorFilter('');
    setSoftOnly(false);
    setSortBy('filename');
    setViewMode('single');
    resetZoom();
    setShowLog(false);
    setUploadNotice('');
    setFailedUploads([]);
    setShowFailedList(false);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setRotations({});
    setFullBleed(false);
    reviewTicksRef.current = [];
    setVelocityPerHour(null);
    setError('');
    try {
      const res = await fetch(`/api/cull-photos?sessionId=${encodeURIComponent(session.id)}`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load photos.');
      const sorted = sortPrintPhotos(Array.isArray(data.photos) ? data.photos : []);
      setPhotos(sorted);
      setUpgradeMigrationMissing(!!data.upgradeMigrationMissing);
      const sess = data.session || session;
      setActiveSession(sess);
      if (sorted.length) {
        const bookmarked = sess.last_filename
          ? sorted.find((p) => String(p.filename).toLowerCase() === String(sess.last_filename).toLowerCase())
          : null;
        setCurrentPhotoId(bookmarked ? bookmarked.id : sorted[0].id);
      } else {
        setCurrentPhotoId(null);
      }
      setCompareRightId(null);
      try {
        window.history.replaceState(null, '', `/cull/?session=${encodeURIComponent(sess.id)}`);
      } catch {}
    } catch (err) {
      setError(err?.message || 'Could not load photos.');
    } finally {
      setLoadingPhotos(false);
    }
  }, [resetZoom]);

  const openLazyDraft = useCallback((draftInfo) => {
    if (!draftInfo) return;
    setActiveSession({
      id: null,
      isDraft: true,
      title: String(draftInfo.title || draftInfo.client_name || 'Untitled Event').trim(),
      delivery_id: draftInfo.delivery_id || null,
      client_id: draftInfo.client_id || null,
      invoice_id: draftInfo.invoice_id || null,
      event_key: draftInfo.event_key || null,
      booking_session_id: draftInfo.booking_session_id || null,
      client_name: draftInfo.client_name || '',
      client_title: draftInfo.client_title || '',
      contact: draftInfo.contact || '',
      event_date: draftInfo.event_date || null,
      last_filename: null,
      missing_count: 0,
      previews_expire_at: null,
      previews_cleared_at: null,
      total: 0,
      picked: 0,
      rejected: 0,
      unflagged: 0,
      previews: 0,
      bytes: 0,
    });
    setPhotos([]);
    setLoadingPhotos(false);
    setFilter('all');
    setMinRating(0);
    setColorFilter('');
    setSoftOnly(false);
    setSortBy('filename');
    setViewMode('single');
    resetZoom();
    setShowLog(false);
    setUploadNotice('');
    setFailedUploads([]);
    setShowFailedList(false);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setRotations({});
    setFullBleed(false);
    setCurrentPhotoId(null);
    setCompareRightId(null);
    reviewTicksRef.current = [];
    setVelocityPerHour(null);
    setError('');
  }, [resetZoom]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loadedSessions = await loadSessions();
      if (cancelled || deepLinkHandledRef.current) return;
      deepLinkHandledRef.current = true;
      try {
        const params = new URLSearchParams(window.location.search);
        const sessionParam = String(params.get('session') || '').trim();
        if (sessionParam) {
          const found = loadedSessions.find((s) => String(s.id) === sessionParam);
          openSession(found || { id: sessionParam, title: 'Loading…' });
          return;
        }
        const eventKey = String(params.get('eventKey') || '').trim();
        const deliveryId = String(params.get('deliveryId') || '').trim();
        const invoiceId = String(params.get('invoiceId') || '').trim();
        const clientId = String(params.get('clientId') || '').trim();
        const bookingSessionId = String(params.get('bookingSessionId') || '').trim();
        const titleParam = String(params.get('title') || '').trim();
        if (eventKey || deliveryId || invoiceId) {
          const existing =
            (deliveryId && loadedSessions.find((s) => String(s.delivery_id || '') === deliveryId)) ||
            (eventKey && loadedSessions.find(
              (s) => String(s.event_key || '') === eventKey && String(s.booking_session_id || '') === bookingSessionId
            )) ||
            (!bookingSessionId && invoiceId && loadedSessions.find(
              (s) => String(s.invoice_id || '') === invoiceId && !String(s.booking_session_id || '')
            )) ||
            null;
          if (existing) {
            openSession(existing);
            return;
          }
          openLazyDraft({
            title: titleParam || String(params.get('clientName') || 'Untitled Event').trim(),
            delivery_id: deliveryId || null,
            client_id: clientId || null,
            invoice_id: invoiceId || null,
            event_key: eventKey || null,
            booking_session_id: bookingSessionId || null,
            client_name: String(params.get('clientName') || '').trim(),
            client_title: String(params.get('clientTitle') || '').trim(),
            contact: String(params.get('contact') || '').trim(),
            event_date: String(params.get('eventDate') || '').trim() || null,
          });
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [loadSessions, openSession, openLazyDraft]);

  const handleCreateSession = async (e) => {
    e.preventDefault();
    const chosenEvent = dbEvents.find((ev) => ev.id === selectedEventId);
    const title = (customTitle.trim() || chosenEvent?.title || '').trim();
    if (!title) return;
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/cull-sessions-create', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          deliveryId: chosenEvent ? chosenEvent.id : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create session.');
      setCreateOpen(false);
      setSelectedEventId('');
      setCustomTitle('');
      notifyDbRefresh('cull-create');
      await loadSessions();
      if (data.session) openSession(data.session);
    } catch (err) {
      setError(err?.message || 'Could not create session.');
    } finally {
      setCreating(false);
    }
  };

  // Derived lists & statistics
  const baseFilenameSorted = useMemo(() => sortPrintPhotos(photos), [photos]);

  const orderedPhotos = useMemo(() => {
    if (sortBy === 'filename') return baseFilenameSorted;
    const list = [...baseFilenameSorted];
    if (sortBy === 'captured') {
      list.sort((a, b) => {
        const ta = a.captured_at ? Date.parse(a.captured_at) : Number.POSITIVE_INFINITY;
        const tb = b.captured_at ? Date.parse(b.captured_at) : Number.POSITIVE_INFINITY;
        if (ta !== tb) return ta - tb;
        return 0;
      });
    } else if (sortBy === 'rating') {
      list.sort((a, b) => (Number(b.rating || 0) - Number(a.rating || 0)));
    } else if (sortBy === 'sharpness') {
      list.sort((a, b) => {
        const sa = a.sharpness ?? -1;
        const sb = b.sharpness ?? -1;
        return sb - sa;
      });
    }
    return list;
  }, [baseFilenameSorted, sortBy]);

  const counts = useMemo(() => {
    let picked = 0;
    let rejected = 0;
    let unflagged = 0;
    let previews = 0;
    let bytes = 0;
    let soft = 0;
    let hasCaptured = false;
    const colors = {};
    for (const p of baseFilenameSorted) {
      if (p.status === 'picked') picked += 1;
      else if (p.status === 'rejected') rejected += 1;
      else unflagged += 1;
      if (p.hasPreview !== false && p.imageUrl) previews += 1;
      bytes += Number(p.bytes || 0);
      if (p.sharpness !== null && p.sharpness !== undefined && p.sharpness < SOFT_SHARPNESS_THRESHOLD) {
        soft += 1;
      }
      if (p.captured_at) hasCaptured = true;
      if (p.color_label) colors[p.color_label] = (colors[p.color_label] || 0) + 1;
    }
    const reviewed = picked + rejected;
    const keepRate = reviewed > 0 ? Math.round((picked / reviewed) * 100) : 0;
    return {
      total: baseFilenameSorted.length,
      picked,
      rejected,
      unflagged,
      reviewed,
      keepRate,
      previews,
      bytes,
      soft,
      hasCaptured,
      colors,
    };
  }, [baseFilenameSorted]);

  const activeFilters = useMemo(
    () => ({ filter, minRating, colorFilter, softOnly }),
    [filter, minRating, colorFilter, softOnly]
  );

  const filteredPhotos = useMemo(
    () => orderedPhotos.filter((p) => matchesPhotoFilters(p, activeFilters)),
    [orderedPhotos, activeFilters]
  );

  const burstMap = useMemo(() => buildBurstMap(baseFilenameSorted, 5), [baseFilenameSorted]);

  const sequenceGroups = useMemo(() => analyzePrintPhotoSequence(baseFilenameSorted), [baseFilenameSorted]);
  const totalMissing = useMemo(
    () => sequenceGroups.reduce((sum, g) => sum + Number(g.missingCount || 0), 0),
    [sequenceGroups]
  );

  const currentIndex = useMemo(() => {
    if (!filteredPhotos.length) return -1;
    const idx = filteredPhotos.findIndex((p) => p.id === currentPhotoId);
    return idx >= 0 ? idx : 0;
  }, [filteredPhotos, currentPhotoId]);

  const currentPhoto = currentIndex >= 0 ? filteredPhotos[currentIndex] : null;
  const currentBurst = currentPhoto ? burstMap.get(currentPhoto.id) || null : null;

  const compareRightPhoto = useMemo(() => {
    if (viewMode !== 'compare' || !filteredPhotos.length) return null;
    if (compareRightId && compareRightId !== currentPhoto?.id) {
      const found = filteredPhotos.find((p) => p.id === compareRightId);
      if (found) return found;
    }
    return filteredPhotos[currentIndex + 1] || filteredPhotos[currentIndex - 1] || null;
  }, [viewMode, filteredPhotos, compareRightId, currentPhoto, currentIndex]);

  // Keep currentPhotoId valid when filters change
  useEffect(() => {
    if (!filteredPhotos.length) {
      setCurrentPhotoId(null);
      return;
    }
    if (!filteredPhotos.some((p) => p.id === currentPhotoId)) {
      setCurrentPhotoId(filteredPhotos[0].id);
    }
  }, [filteredPhotos, currentPhotoId]);

  // Keep active filmstrip thumb centered in view
  useEffect(() => {
    if ((viewMode === 'single' || viewMode === 'compare') && showFilmstrip && filmstripActiveRef.current) {
      filmstripActiveRef.current.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [currentPhotoId, viewMode, showFilmstrip]);

  // Preload next 3 + prev 1 photos in Single/Compare for instant flipping
  useEffect(() => {
    if (viewMode === 'grid' || currentIndex < 0) return;
    const toPreload = [
      filteredPhotos[currentIndex + 1],
      filteredPhotos[currentIndex + 2],
      filteredPhotos[currentIndex + 3],
      filteredPhotos[currentIndex - 1],
    ].filter((p) => p && p.imageUrl);
    toPreload.forEach((p) => {
      const img = new Image();
      img.src = p.imageUrl;
    });
  }, [viewMode, currentIndex, filteredPhotos]);

  const scheduleBookmarkSave = useCallback((sessionId, filename) => {
    if (!sessionId || !filename) return;
    if (bookmarkTimerRef.current) clearTimeout(bookmarkTimerRef.current);
    bookmarkTimerRef.current = setTimeout(() => {
      fetch('/api/cull-session-update', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, lastFilename: filename }),
      }).catch(() => {});
    }, 600);
  }, []);

  const recordReviewVelocity = useCallback(() => {
    const now = Date.now();
    const ticks = reviewTicksRef.current;
    ticks.push(now);
    // Keep only ticks within the last 10 minutes
    const cutoff = now - 10 * 60 * 1000;
    while (ticks.length > 0 && ticks[0] < cutoff) ticks.shift();
    if (ticks.length >= 5) {
      const spanMin = Math.max(0.25, (now - ticks[0]) / 60000);
      setVelocityPerHour(Math.round((ticks.length / spanMin) * 60));
    }
  }, []);

  const goRelative = useCallback((delta) => {
    if (!filteredPhotos.length) return;
    const nextIdx = Math.min(filteredPhotos.length - 1, Math.max(0, currentIndex + delta));
    const target = filteredPhotos[nextIdx];
    if (target) {
      setCurrentPhotoId(target.id);
      if (viewMode === 'single') resetZoom();
      if (activeSession?.id) scheduleBookmarkSave(activeSession.id, target.filename);
    }
  }, [filteredPhotos, currentIndex, activeSession, scheduleBookmarkSave, viewMode, resetZoom]);

  const cycleCompareRight = useCallback((delta) => {
    if (filteredPhotos.length < 2) return;
    const curRightIdx = compareRightPhoto ? filteredPhotos.findIndex((p) => p.id === compareRightPhoto.id) : currentIndex;
    let nextIdx = curRightIdx + delta;
    while (nextIdx >= 0 && nextIdx < filteredPhotos.length && filteredPhotos[nextIdx].id === currentPhoto?.id) {
      nextIdx += delta > 0 ? 1 : -1;
    }
    if (nextIdx >= 0 && nextIdx < filteredPhotos.length) {
      setCompareRightId(filteredPhotos[nextIdx].id);
    }
  }, [filteredPhotos, compareRightPhoto, currentIndex, currentPhoto]);

  const jumpToNextUnflagged = useCallback(() => {
    if (!filteredPhotos.length) return;
    for (let i = currentIndex + 1; i < filteredPhotos.length; i += 1) {
      if ((filteredPhotos[i].status || 'unflagged') === 'unflagged') {
        setCurrentPhotoId(filteredPhotos[i].id);
        resetZoom();
        return;
      }
    }
    const first = filteredPhotos.find((p) => (p.status || 'unflagged') === 'unflagged');
    if (first) {
      setCurrentPhotoId(first.id);
      resetZoom();
    } else {
      showToast('All visible photos have been reviewed!');
    }
  }, [filteredPhotos, currentIndex, resetZoom, showToast]);

  /**
   * Race-safe single-photo mutation (status / rating / colorLabel) with Undo stack.
   */
  const mutatePhoto = useCallback(async (photo, patch, { shouldAdvance = false, recordUndo = true, toastText = '' } = {}) => {
    if (!photo?.id || !activeSession?.id) return;
    const prevState = {
      status: photo.status || 'unflagged',
      rating: Number(photo.rating || 0),
      color_label: photo.color_label || null,
    };
    let nextStatus = patch.status !== undefined ? patch.status : prevState.status;
    let nextRating = patch.rating !== undefined ? Number(patch.rating || 0) : prevState.rating;
    if (patch.status === 'rejected' || patch.status === 'unflagged') {
      if (patch.rating === undefined) nextRating = 0;
    } else if (patch.rating !== undefined) {
      if (nextRating > 0 && patch.status === undefined) {
        nextStatus = 'picked';
      } else if (nextRating === 0 && patch.status === undefined && prevState.status === 'picked') {
        nextStatus = 'unflagged';
      }
    }
    const nextState = {
      status: nextStatus,
      rating: nextRating,
      color_label: patch.colorLabel !== undefined ? patch.colorLabel : prevState.color_label,
    };

    // No-op check
    if (
      prevState.status === nextState.status
      && prevState.rating === nextState.rating
      && prevState.color_label === nextState.color_label
    ) {
      if (shouldAdvance && viewMode === 'single') goRelative(1);
      return;
    }

    if (nextState.status !== 'unflagged' && nextState.status !== prevState.status) recordReviewVelocity();

    const seq = (photoSeqRef.current.get(photo.id) || 0) + 1;
    photoSeqRef.current.set(photo.id, seq);

    // Fix #5: keep stable neighbor if photo leaves active filter OR Auto-Next is ON
    const leavesFilter = !matchesPhotoFilters({ ...photo, ...nextState }, activeFilters);
    const photoIdx = filteredPhotos.findIndex((p) => p.id === photo.id);
    const neighbor = photoIdx >= 0
      ? (filteredPhotos[photoIdx + 1] || filteredPhotos[photoIdx - 1] || null)
      : null;
    const advanceNow = (shouldAdvance || leavesFilter) && photo.id === currentPhoto?.id && viewMode === 'single' && neighbor;
    const bookmarkFilename = advanceNow ? neighbor.filename : photo.filename;

    if (recordUndo) {
      const actionLabel = toastText || (
        patch.status ? `${patch.status[0].toUpperCase()}${patch.status.slice(1)}`
          : patch.rating !== undefined ? `${patch.rating}★`
          : patch.colorLabel ? `${patch.colorLabel} label`
          : 'Edit'
      );
      setRedoStack([]);
      setUndoStack((prev) => [
        ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
        {
          label: `${actionLabel} · ${stripFileExtension(photo.filename)}`,
          focusId: photo.id,
          items: [{ id: photo.id, prev: prevState, next: nextState }],
        },
      ]);
    }

    setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, ...nextState } : p)));
    setActiveSession((prev) => (prev ? { ...prev, last_filename: bookmarkFilename } : prev));

    if (advanceNow) {
      setCurrentPhotoId(neighbor.id);
      resetZoom();
    }

    setPendingSync((n) => n + 1);
    try {
      const res = await fetch('/api/cull-photo-status', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession.id,
          photoId: photo.id,
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
          ...(patch.colorLabel !== undefined ? { colorLabel: patch.colorLabel } : {}),
          lastFilename: bookmarkFilename,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.upgradeMigrationMissing) setUpgradeMigrationMissing(true);
        throw new Error(data.error || 'Save failed');
      }
    } catch (err) {
      // Only revert if no newer edit happened on this photo while in flight
      if (photoSeqRef.current.get(photo.id) === seq) {
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, ...prevState } : p)));
      }
      setError(err?.message || 'Could not save change. Check your connection.');
    } finally {
      setPendingSync((n) => Math.max(0, n - 1));
    }
  }, [activeSession, activeFilters, filteredPhotos, currentPhoto, viewMode, goRelative, resetZoom, recordReviewVelocity]);

  /**
   * Race-safe batch mutation (Grid multi-select, Burst Keep Best, Compare Pick A / Reject B).
   */
  const mutatePhotosBatch = useCallback(async (targetPhotos, patch, { label = 'Batch update', recordUndo = true } = {}) => {
    if (!activeSession?.id || !targetPhotos.length) return;
    const items = [];
    const seqById = new Map();

    for (const p of targetPhotos) {
      const prevState = {
        status: p.status || 'unflagged',
        rating: Number(p.rating || 0),
        color_label: p.color_label || null,
      };
      let nextStatus = patch.status !== undefined ? patch.status : prevState.status;
      let nextRating = patch.rating !== undefined ? Number(patch.rating || 0) : prevState.rating;
      if (patch.status === 'rejected' || patch.status === 'unflagged') {
        if (patch.rating === undefined) nextRating = 0;
      } else if (patch.rating !== undefined) {
        if (nextRating > 0 && patch.status === undefined) nextStatus = 'picked';
        else if (nextRating === 0 && patch.status === undefined && prevState.status === 'picked') nextStatus = 'unflagged';
      }
      const nextState = {
        status: nextStatus,
        rating: nextRating,
        color_label: patch.colorLabel !== undefined ? patch.colorLabel : prevState.color_label,
      };
      items.push({ id: p.id, prev: prevState, next: nextState });
      const seq = (photoSeqRef.current.get(p.id) || 0) + 1;
      photoSeqRef.current.set(p.id, seq);
      seqById.set(p.id, seq);
    }

    if (recordUndo) {
      setRedoStack([]);
      setUndoStack((prev) => [
        ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
        { label, focusId: targetPhotos[0].id, items },
      ]);
    }

    const nextById = new Map(items.map((it) => [it.id, it.next]));
    setPhotos((prev) => prev.map((p) => (nextById.has(p.id) ? { ...p, ...nextById.get(p.id) } : p)));

    setPendingSync((n) => n + 1);
    try {
      // Chunk to 250 max per server limit
      const ids = items.map((it) => it.id);
      for (let i = 0; i < ids.length; i += 250) {
        const chunk = ids.slice(i, i + 250);
        const res = await fetch('/api/cull-photo-batch', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: activeSession.id,
            photoIds: chunk,
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
            ...(patch.colorLabel !== undefined ? { colorLabel: patch.colorLabel } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (data.upgradeMigrationMissing) setUpgradeMigrationMissing(true);
          throw new Error(data.error || 'Batch update failed');
        }
      }
      showToast(label);
    } catch (err) {
      const prevById = new Map(items.map((it) => [it.id, it.prev]));
      setPhotos((prev) => prev.map((p) => {
        if (!prevById.has(p.id)) return p;
        if (photoSeqRef.current.get(p.id) !== seqById.get(p.id)) return p;
        return { ...p, ...prevById.get(p.id) };
      }));
      setError(err?.message || 'Could not save batch update.');
    } finally {
      setPendingSync((n) => Math.max(0, n - 1));
    }
  }, [activeSession, showToast]);

  const handleUndo = useCallback(async () => {
    if (!undoStack.length || !activeSession?.id) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), entry]);

    const prevById = new Map(entry.items.map((it) => [it.id, it.prev]));
    for (const it of entry.items) {
      photoSeqRef.current.set(it.id, (photoSeqRef.current.get(it.id) || 0) + 1);
    }
    setPhotos((prev) => prev.map((p) => (prevById.has(p.id) ? { ...p, ...prevById.get(p.id) } : p)));
    if (entry.focusId) setCurrentPhotoId(entry.focusId);
    showToast(`Undid ${entry.label}`);

    // Group identical previous states for efficient batch sync
    const groups = new Map();
    for (const it of entry.items) {
      const key = JSON.stringify(it.prev);
      if (!groups.has(key)) groups.set(key, { state: it.prev, ids: [] });
      groups.get(key).ids.push(it.id);
    }

    setPendingSync((n) => n + 1);
    try {
      for (const { state, ids } of groups.values()) {
        for (let i = 0; i < ids.length; i += 250) {
          const chunk = ids.slice(i, i + 250);
          const body = {
            sessionId: activeSession.id,
            photoIds: chunk,
            status: state.status,
            ...(!upgradeMigrationMissing ? { rating: state.rating, colorLabel: state.color_label } : {}),
          };
          const res = await fetch('/api/cull-photo-batch', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error('Undo sync failed');
        }
      }
    } catch {
      setError('Undo saved locally, but server sync failed. Reload to verify.');
    } finally {
      setPendingSync((n) => Math.max(0, n - 1));
    }
  }, [undoStack, activeSession, upgradeMigrationMissing, showToast]);
  const handleRedo = useCallback(async () => {
    if (!redoStack.length || !activeSession?.id) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), entry]);

    const nextById = new Map(entry.items.map((it) => [it.id, it.next]));
    for (const it of entry.items) {
      photoSeqRef.current.set(it.id, (photoSeqRef.current.get(it.id) || 0) + 1);
    }
    setPhotos((prev) => prev.map((p) => (nextById.has(p.id) ? { ...p, ...nextById.get(p.id) } : p)));
    if (entry.focusId) setCurrentPhotoId(entry.focusId);
    showToast(`Redid ${entry.label}`);

    const groups = new Map();
    for (const it of entry.items) {
      const key = JSON.stringify(it.next);
      if (!groups.has(key)) groups.set(key, { state: it.next, ids: [] });
      groups.get(key).ids.push(it.id);
    }

    setPendingSync((n) => n + 1);
    try {
      for (const { state, ids } of groups.values()) {
        for (let i = 0; i < ids.length; i += 250) {
          const chunk = ids.slice(i, i + 250);
          const body = {
            sessionId: activeSession.id,
            photoIds: chunk,
            status: state.status,
            ...(!upgradeMigrationMissing ? { rating: state.rating, colorLabel: state.color_label } : {}),
          };
          const res = await fetch('/api/cull-photo-batch', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error('Redo sync failed');
        }
      }
    } catch {
      setError('Redo saved locally, but server sync failed. Reload to verify.');
    } finally {
      setPendingSync((n) => Math.max(0, n - 1));
    }
  }, [redoStack, activeSession, upgradeMigrationMissing, showToast]);

  const rotatePhoto = useCallback((photoId, delta) => {
    if (!photoId) return;
    setRotations((prev) => ({
      ...prev,
      [photoId]: rotateCullAngle(prev[photoId] || 0, delta),
    }));
  }, []);


  // Burst: Keep current photo as Picked, Reject all others in the burst
  const handleKeepBestInBurst = useCallback(async () => {
    if (!currentPhoto || !currentBurst || !activeSession?.id) return;
    const byId = new Map(photos.map((p) => [p.id, p]));
    const others = currentBurst.photoIds
      .filter((id) => id !== currentPhoto.id)
      .map((id) => byId.get(id))
      .filter(Boolean);
    if (!others.length) return;

    // Combine into a single undo entry
    const undoItems = [
      {
        id: currentPhoto.id,
        prev: { status: currentPhoto.status || 'unflagged', rating: Number(currentPhoto.rating || 0), color_label: currentPhoto.color_label || null },
        next: { status: 'picked', rating: Math.max(1, Number(currentPhoto.rating || 0)), color_label: currentPhoto.color_label || null },
      },
      ...others.map((p) => ({
        id: p.id,
        prev: { status: p.status || 'unflagged', rating: Number(p.rating || 0), color_label: p.color_label || null },
        next: { status: 'rejected', rating: 0, color_label: p.color_label || null },
      })),
    ];
    setRedoStack([]);
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
      { label: `Burst keep 1, reject ${others.length}`, focusId: currentPhoto.id, items: undoItems },
    ]);

    await mutatePhoto(currentPhoto, { status: 'picked', rating: Math.max(1, Number(currentPhoto.rating || 0)) }, { shouldAdvance: false, recordUndo: false });
    await mutatePhotosBatch(others, { status: 'rejected', rating: 0 }, {
      label: `Kept ${stripFileExtension(currentPhoto.filename)}, rejected ${others.length} in burst`,
      recordUndo: false,
    });
  }, [currentPhoto, currentBurst, activeSession, photos, mutatePhoto, mutatePhotosBatch]);

  // Compare: Pick winner, reject loser
  const handleCompareChoose = useCallback(async (winner, loser) => {
    if (!winner || !loser) return;
    const undoItems = [
      {
        id: winner.id,
        prev: { status: winner.status || 'unflagged', rating: Number(winner.rating || 0), color_label: winner.color_label || null },
        next: { status: 'picked', rating: Math.max(1, Number(winner.rating || 0)), color_label: winner.color_label || null },
      },
      {
        id: loser.id,
        prev: { status: loser.status || 'unflagged', rating: Number(loser.rating || 0), color_label: loser.color_label || null },
        next: { status: 'rejected', rating: 0, color_label: loser.color_label || null },
      },
    ];
    setRedoStack([]);
    setUndoStack((prev) => [
      ...prev.slice(-(MAX_UNDO_HISTORY - 1)),
      { label: `Compare keep ${stripFileExtension(winner.filename)}`, focusId: winner.id, items: undoItems },
    ]);
    await Promise.all([
      mutatePhoto(winner, { status: 'picked', rating: Math.max(1, Number(winner.rating || 0)) }, { shouldAdvance: false, recordUndo: false }),
      mutatePhoto(loser, { status: 'rejected', rating: 0 }, { shouldAdvance: false, recordUndo: false }),
    ]);
    showToast(`Picked ${stripFileExtension(winner.filename)} · Rejected ${stripFileExtension(loser.filename)}`);
    // Advance the losing slot to next candidate automatically if autoNext is on
    if (autoNext) {
      if (winner.id === compareRightPhoto?.id) {
        setCurrentPhotoId(winner.id);
      }
      cycleCompareRight(1);
    }
  }, [mutatePhoto, showToast, autoNext, compareRightPhoto, cycleCompareRight]);

  // Keyboard shortcuts inside active session
  useEffect(() => {
    if (!activeSession || exportOpen || createOpen || confirmModal) return undefined;
    const onKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
      const key = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (shortcutsOpen) { setShortcutsOpen(false); return; }
        if (zoomed) { resetZoom(); return; }
        if (fullBleed) { setFullBleed(false); return; }
        if (selectedIds.size) { setSelectedIds(new Set()); return; }
        return;
      }
      if (shortcutsOpen) return;

      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === 'a' && viewMode === 'grid') {
        e.preventDefault();
        setSelectedIds(new Set(filteredPhotos.map((p) => p.id)));
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.key === 'ArrowRight' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        if (viewMode === 'compare' && !e.shiftKey) cycleCompareRight(1);
        else goRelative(1);
      } else if (e.key === 'ArrowLeft' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        if (viewMode === 'compare' && e.key === 'ArrowLeft' && !e.shiftKey) cycleCompareRight(-1);
        else goRelative(-1);
      } else if (e.key === 'Home' && filteredPhotos.length) {
        e.preventDefault();
        setCurrentPhotoId(filteredPhotos[0].id);
        resetZoom();
      } else if (e.key === 'End' && filteredPhotos.length) {
        e.preventDefault();
        setCurrentPhotoId(filteredPhotos[filteredPhotos.length - 1].id);
        resetZoom();
      } else if (key === 'j') {
        e.preventDefault();
        jumpToNextUnflagged();
      } else if (key === 'x' && currentPhoto) {
        e.preventDefault();
        mutatePhoto(currentPhoto, { status: 'rejected', rating: 0 }, { shouldAdvance: autoNext });
      } else if (key === 'u' && currentPhoto) {
        e.preventDefault();
        mutatePhoto(currentPhoto, { status: 'unflagged', rating: 0 }, { shouldAdvance: false });
      } else if (['0', '1', '2', '3', '4', '5'].includes(key) && currentPhoto) {
        e.preventDefault();
        const r = Number(key);
        const nextR = (r > 0 && Number(currentPhoto.rating || 0) === r) ? 0 : r;
        mutatePhoto(
          currentPhoto,
          nextR > 0 ? { rating: nextR, status: 'picked' } : { rating: 0, status: 'unflagged' },
          { shouldAdvance: nextR > 0 && autoNext }
        );
      } else if (key === 'z' && viewMode !== 'grid' && currentPhoto) {
        e.preventDefault();
        if (e.shiftKey) {
          resetZoom();
        } else {
          setZoomLevel(getNextCullZoomScale(zoomScale));
        }
      } else if (key === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'grid' ? 'single' : 'grid'));
        resetZoom();
      } else if (key === 'c') {
        e.preventDefault();
        setViewMode((m) => (m === 'compare' ? 'single' : 'compare'));
        resetZoom();
      } else if (key === 'f' && viewMode !== 'grid') {
        e.preventDefault();
        setShowFilmstrip((v) => !v);
      } else if (key === 'e' && viewMode !== 'grid') {
        e.preventDefault();
        setShowExif((v) => !v);
      } else if (e.key === 'Tab' && viewMode !== 'grid') {
        e.preventDefault();
        setFullBleed((v) => !v);
      } else if (e.key === '[' && viewMode !== 'grid' && currentPhoto) {
        e.preventDefault();
        rotatePhoto(currentPhoto.id, -90);
      } else if (e.key === ']' && viewMode !== 'grid' && currentPhoto) {
        e.preventDefault();
        rotatePhoto(currentPhoto.id, 90);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSession, exportOpen, createOpen, confirmModal, shortcutsOpen, zoomed, zoomScale, selectedIds,
    viewMode, filteredPhotos, currentPhoto, autoNext, fullBleed, handleUndo, handleRedo, rotatePhoto, goRelative, cycleCompareRight,
    jumpToNextUnflagged, mutatePhoto, resetZoom, setZoomLevel,
  ]);

  // Unified upload pipeline (supports RAW, images, drag-drop folders, streaming merge, retry)
  const runUploadBatch = useCallback(async (rawFiles, { isRetry = false } = {}) => {
    if (!rawFiles.length || (!activeSession?.id && !activeSession?.isDraft)) return;
    setError('');
    setUploadNotice('');
    if (isRetry) setFailedUploads([]);

    const supported = rawFiles.filter(isSupportedCullFile);
    const ignoredCount = rawFiles.length - supported.length;

    // Deduplicate using cleanCullFilename (identical to server!)
    // Allow re-uploading if existing row had its R2 preview cleared (hasPreview === false)
    const existingWithPreview = new Set(
      photos
        .filter((p) => p.hasPreview !== false && p.imageUrl)
        .map((p) => cleanCullFilename(p.filename).toLowerCase())
    );
    const seenInBatch = new Set();
    const toUpload = [];
    let skippedDupes = 0;

    for (const file of supported) {
      const cleanName = cleanCullFilename(file.name);
      const key = cleanName.toLowerCase();
      if (!key || existingWithPreview.has(key) || seenInBatch.has(key)) {
        skippedDupes += 1;
        continue;
      }
      seenInBatch.add(key);
      toUpload.push(file);
    }

    if (!toUpload.length) {
      const parts = [];
      if (skippedDupes > 0) parts.push(`${skippedDupes} already uploaded (skipped instantly)`);
      if (ignoredCount > 0) parts.push(`${ignoredCount} unsupported file${ignoredCount === 1 ? '' : 's'} ignored`);
      setUploadNotice(parts.join(' · ') || 'No new supported photo files selected.');
      return;
    }

    toUpload.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

    uploadAbortRef.current = false;
    setUploading(true);
    setUploadProgress({ done: 0, total: toUpload.length, skipped: skippedDupes, failed: 0, activeFile: '' });

    let targetSessionId = activeSession.id;
    if (!targetSessionId && activeSession.isDraft) {
      try {
        const createRes = await fetch('/api/cull-sessions-create', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: activeSession.title,
            deliveryId: activeSession.delivery_id || null,
            clientId: activeSession.client_id || null,
            invoiceId: activeSession.invoice_id || null,
            eventKey: activeSession.event_key || null,
            bookingSessionId: activeSession.booking_session_id || null,
          }),
        });
        const createData = await createRes.json().catch(() => ({}));
        if (!createRes.ok || !createData.session?.id) {
          throw new Error(createData.error || 'Could not initialize culling session.');
        }
        targetSessionId = createData.session.id;
        const persistedSession = {
          ...activeSession,
          ...createData.session,
          isDraft: false,
        };
        setActiveSession(persistedSession);
        try {
          window.history.replaceState(null, '', `/cull/?session=${encodeURIComponent(targetSessionId)}`);
        } catch {}
      } catch (err) {
        setUploading(false);
        setUploadProgress(null);
        setError(err?.message || 'Could not initialize culling session.');
        return;
      }
    }

    const baseOrder = photos.length;
    let cursor = 0;
    let doneCount = 0;
    let serverSkipped = 0;
    let addedCount = 0;
    let latestExpiry = activeSession.previews_expire_at || null;
    const failedList = [];
    const pendingMerge = [];

    const flushMergedPhotos = () => {
      if (!pendingMerge.length) return;
      const batch = pendingMerge.splice(0, pendingMerge.length);
      setPhotos((prev) => {
        const byId = new Map(prev.map((p) => [p.id, p]));
        for (const p of batch) byId.set(p.id, p);
        const merged = sortPrintPhotos(Array.from(byId.values()));
        return merged;
      });
    };

    const uploadOne = async (file, order) => {
      const processed = await processCullUploadFile(file);
      const cleanName = cleanCullFilename(file.name);
      const form = new FormData();
      form.append('sessionId', targetSessionId);
      form.append('filename', cleanName);
      form.append('sortOrder', String(order));
      form.append('file', processed.previewBlob, cleanName);
      if (processed.thumbBlob) form.append('thumb', processed.thumbBlob, `thumb-${cleanName}`);
      if (processed.capturedAt) form.append('capturedAt', processed.capturedAt);
      if (processed.exif) form.append('exif', JSON.stringify(processed.exif));
      if (processed.sharpness !== null && processed.sharpness !== undefined) {
        form.append('sharpness', String(processed.sharpness));
      }

      const res = await fetch('/api/cull-photo-upload', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    };

    const worker = async () => {
      while (cursor < toUpload.length && !uploadAbortRef.current) {
        const idx = cursor;
        cursor += 1;
        const file = toUpload[idx];
        setUploadProgress((p) => (p ? { ...p, activeFile: file.name } : p));
        let result = null;
        let lastErr = null;
        try {
          result = await uploadOne(file, baseOrder + idx);
        } catch (err1) {
          lastErr = err1;
          // Retry once for transient network glitches (skip retry if file is genuinely unreadable)
          const msg = String(err1?.message || '');
          if (!msg.includes('No embedded JPEG') && !msg.includes('Unsupported')) {
            try {
              result = await uploadOne(file, baseOrder + idx);
              lastErr = null;
            } catch (err2) {
              lastErr = err2;
            }
          }
        }

        if (result?.photo) {
          if (result.skipped) {
            serverSkipped += 1;
          } else {
            addedCount += 1;
            pendingMerge.push(result.photo);
          }
          if (result.previews_expire_at) latestExpiry = result.previews_expire_at;
          // Stream into gallery immediately on first photo, then every 3 photos so user can cull live!
          if (doneCount === 0 || pendingMerge.length >= 3) {
            flushMergedPhotos();
          }
        } else if (lastErr) {
          failedList.push({ file, reason: lastErr?.message || 'Upload failed' });
        }

        doneCount += 1;
        setUploadProgress({
          done: doneCount,
          total: toUpload.length,
          skipped: skippedDupes + serverSkipped,
          failed: failedList.length,
          activeFile: file.name,
        });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(UPLOAD_CONCURRENCY, toUpload.length) }, () => worker())
    );
    flushMergedPhotos();

    if (latestExpiry) {
      setActiveSession((prev) => (prev ? { ...prev, previews_expire_at: latestExpiry, previews_cleared_at: null } : prev));
    }

    setFailedUploads((prev) => (isRetry ? failedList : [...prev, ...failedList]));

    const totalSkipped = skippedDupes + serverSkipped;
    const parts = [];
    if (addedCount > 0) {
      parts.push(`Uploaded ${addedCount} new`);
      notifyDbRefresh('cull-upload');
    }
    if (totalSkipped > 0) parts.push(`skipped ${totalSkipped} duplicate${totalSkipped === 1 ? '' : 's'}`);
    if (ignoredCount > 0) parts.push(`ignored ${ignoredCount} non-photo`);
    if (failedList.length > 0) parts.push(`${failedList.length} failed`);
    if (uploadAbortRef.current) parts.push('paused by user');
    setUploadNotice(parts.join(' · ') || 'Upload complete.');
    setUploading(false);
    setUploadProgress(null);

    // Sync cached missing_count to session so Home screen stays fast without full table scans
    if (addedCount > 0) {
      setPhotos((latest) => {
        const groups = analyzePrintPhotoSequence(latest);
        const missingCount = groups.reduce((s, g) => s + Number(g.missingCount || 0), 0);
        fetch('/api/cull-session-update', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: targetSessionId, missingCount }),
        }).catch(() => {});
        return latest;
      });
    }
  }, [activeSession, photos]);

  const handleFilesSelected = (event) => {
    const rawFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (rawFiles.length) runUploadBatch(rawFiles);
  };

  // Workspace Drag & Drop (files & entire folders)
  const handleDragEnter = (e) => {
    if (!activeSession) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };
  const handleDragOver = (e) => {
    if (!activeSession) return;
    e.preventDefault();
  };
  const handleDragLeave = (e) => {
    if (!activeSession) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };
  const handleDrop = async (e) => {
    if (!activeSession) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (uploading) return;
    const dropped = await collectDroppedFiles(e.dataTransfer);
    if (dropped.length) runUploadBatch(dropped);
  };

  // Safe destructive actions modal handler
  const handleConfirmExecute = async (e) => {
    e.preventDefault();
    if (!confirmModal) return;
    setConfirmBusy(true);
    setError('');
    try {
      if (confirmModal.type === 'delete-session') {
        const res = await fetch('/api/cull-sessions-delete', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: confirmModal.session.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not delete session.');
        if (activeSession?.id === confirmModal.session.id) {
          setActiveSession(null);
          setPhotos([]);
        }
        setConfirmModal(null);
        notifyDbRefresh('cull-delete');
        await loadSessions();
        showToast(`Deleted "${confirmModal.session.title}"`);
      } else if (confirmModal.type === 'clear-r2') {
        const keepMetadata = confirmModal.mode === 'previews-only';
        const res = await fetch('/api/cull-session-update', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: activeSession.id,
            ...(keepMetadata ? { clearPreviews: true } : { clearPhotos: true }),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (data.upgradeMigrationMissing) setUpgradeMigrationMissing(true);
          throw new Error(data.error || 'Could not clear R2 previews.');
        }
        if (keepMetadata) {
          setPhotos((prev) => prev.map((p) => ({
            ...p, hasPreview: false, imageUrl: null, thumbUrl: null, bytes: 0,
          })));
          setActiveSession((prev) => (prev ? {
            ...prev, previews_expire_at: null, previews_cleared_at: data.previews_cleared_at || new Date().toISOString(),
          } : prev));
          setUploadNotice('R2 preview files cleared to free storage — your pick list, ratings, and exports are still intact.');
        } else {
          setPhotos([]);
          setCurrentPhotoId(null);
          setActiveSession((prev) => (prev ? { ...prev, previews_expire_at: null, last_filename: null } : prev));
          setUploadNotice('All preview photos and photo records cleared.');
        }
        setConfirmModal(null);
      }
    } catch (err) {
      setError(err?.message || 'Action failed.');
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleExtendExpiry = async () => {
    if (!activeSession?.id) return;
    try {
      const res = await fetch('/api/cull-session-update', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.id, extendExpiry: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not extend expiry.');
      setActiveSession((prev) => (prev ? { ...prev, previews_expire_at: data.previews_expire_at } : prev));
      showToast('R2 preview expiry extended by 30 days');
    } catch (err) {
      setError(err?.message || 'Could not extend expiry.');
    }
  };

  const handleRunR2Cleanup = async () => {
    if (cleaningR2) return;
    setCleaningR2(true);
    try {
      const res = await fetch('/api/cull-cleanup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeOrphans: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not run R2 cleanup.');
      const expired = Number(data.clearedSessions || 0);
      const orphans = Number(data.deletedOrphanKeys || 0);
      const freed = Number(data.freedBytes || 0);
      if (expired > 0) await loadSessions();
      if (expired === 0 && orphans === 0) {
        showToast('R2 storage is clean · 0 expired, 0 orphans');
      } else {
        const parts = [];
        if (expired > 0) parts.push(`${expired} expired ${expired === 1 ? 'session' : 'sessions'}`);
        if (orphans > 0) parts.push(`${orphans} orphan ${orphans === 1 ? 'file' : 'files'}`);
        const freedLabel = freed > 0 ? ` (${formatBytes(freed)} freed)` : '';
        showToast(`Cleaned ${parts.join(' & ')}${freedLabel}`);
      }
    } catch (err) {
      setError(err?.message || 'Could not run R2 cleanup.');
    } finally {
      setCleaningR2(false);
    }
  };

  // Zoom click, wheel, pinch & pan handlers (Single + Compare panes)
  const zoomAtPoint = (containerEl, clientX, clientY, targetScale = 2) => {
    const img = containerEl?.querySelector('img');
    let nextOrigin = null;
    if (img) {
      const rect = img.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        nextOrigin = {
          x: Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)),
          y: Math.min(100, Math.max(0, ((clientY - rect.top) / rect.height) * 100)),
        };
      }
    }
    setPanOffset({ x: 0, y: 0 });
    setPanOffsetB({ x: 0, y: 0 });
    setZoomLevel(targetScale, nextOrigin);
  };

  const handleStageDoubleClick = (e) => {
    if (zoomed) {
      resetZoom();
      return;
    }
    zoomAtPoint(e.currentTarget, e.clientX, e.clientY, 2);
  };

  const handleStageWheel = (e) => {
    if (Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoomLevel(zoomScale * factor);
  };

  const handleStageTouchStartZoom = (e) => {
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[1].clientX - e.touches[0].clientX,
        e.touches[1].clientY - e.touches[0].clientY,
      );
      pinchRef.current = { dist, startScale: zoomScale };
      panDragRef.current = null;
      touchStartRef.current = null;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        if (zoomed) resetZoom();
        else zoomAtPoint(e.currentTarget, e.touches[0].clientX, e.touches[0].clientY, 2);
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const handleStageTouchMoveZoom = (e) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.dist > 0) {
      e.preventDefault();
      const dist = Math.hypot(
        e.touches[1].clientX - e.touches[0].clientX,
        e.touches[1].clientY - e.touches[0].clientY,
      );
      setZoomLevel(pinchRef.current.startScale * (dist / pinchRef.current.dist));
    }
  };

  const handleStageTouchEndZoom = (e) => {
    if (e.touches.length < 2) pinchRef.current = null;
  };

  const handlePanPointerDown = (e, slot = 'A') => {
    if (!zoomed || e.button !== 0 || pinchRef.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const activePan = (slot === 'B' && !syncPanLock) ? panOffsetB : panOffset;
    panDragRef.current = { slot, startX: e.clientX, startY: e.clientY, origX: activePan.x, origY: activePan.y };
  };
  const handlePanPointerMove = (e) => {
    if (!panDragRef.current || pinchRef.current) return;
    const dx = e.clientX - panDragRef.current.startX;
    const dy = e.clientY - panDragRef.current.startY;
    const nextPan = { x: panDragRef.current.origX + dx, y: panDragRef.current.origY + dy };
    if (panDragRef.current.slot === 'B' && !syncPanLock) {
      setPanOffsetB(nextPan);
    } else {
      setPanOffset(nextPan);
      if (syncPanLock) setPanOffsetB(nextPan);
    }
  };
  const handlePanPointerUp = () => {
    panDragRef.current = null;
  };

  // Grid multi-select click handler
  const handleGridSelectToggle = (photoId, e) => {
    e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (e.shiftKey && lastGridClickIdRef.current) {
        const a = filteredPhotos.findIndex((p) => p.id === lastGridClickIdRef.current);
        const b = filteredPhotos.findIndex((p) => p.id === photoId);
        if (a >= 0 && b >= 0) {
          const [start, end] = a < b ? [a, b] : [b, a];
          for (let i = start; i <= end; i += 1) next.add(filteredPhotos[i].id);
          return next;
        }
      }
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
    lastGridClickIdRef.current = photoId;
  };

  // Export computations
  const exportPhotos = useMemo(() => {
    if (exportScope === 'picked') return baseFilenameSorted.filter((p) => p.status === 'picked' || Number(p.rating || 0) > 0);
    if (exportScope === 'rejected') return baseFilenameSorted.filter((p) => p.status === 'rejected');
    if (exportScope === 'star3') return baseFilenameSorted.filter((p) => Number(p.rating || 0) >= 3);
    if (exportScope === 'star4') return baseFilenameSorted.filter((p) => Number(p.rating || 0) >= 4);
    if (exportScope === 'star5') return baseFilenameSorted.filter((p) => Number(p.rating || 0) === 5);
    return baseFilenameSorted;
  }, [baseFilenameSorted, exportScope]);

  const solidBatches = useMemo(() => buildSolidExplorerBatches(exportPhotos, 100), [exportPhotos]);
  const lineListText = useMemo(
    () => exportPhotos.map((p) => stripFileExtension(p.filename)).join('\n'),
    [exportPhotos]
  );
  const commaListText = useMemo(
    () => exportPhotos.map((p) => stripFileExtension(p.filename)).join(', '),
    [exportPhotos]
  );

  const handleCopy = async (key, text) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1800);
    }
  };

  const handleDownloadXmpZip = () => {
    if (!exportPhotos.length) return;
    const blob = buildXmpZipBlob(exportPhotos);
    const slug = String(activeSession?.title || 'cull').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 48);
    triggerDownload(blob, `${slug}-${exportScope}-xmp.zip`);
    showToast(`Downloaded ${exportPhotos.length} XMP sidecar files`);
  };

  const handleDownloadCsv = () => {
    if (!exportPhotos.length) return;
    const csv = buildCullCsv(exportPhotos);
    const slug = String(activeSession?.title || 'cull').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 48);
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${slug}-${exportScope}.csv`);
    showToast(`Downloaded CSV (${exportPhotos.length} rows)`);
  };

  const backToSessions = () => {
    try {
      window.history.replaceState(null, '', '/cull/');
    } catch {}
    setActiveSession(null);
    setPhotos([]);
    setCurrentPhotoId(null);
    setCompareRightId(null);
    resetZoom();
    setShowLog(false);
    setUploadNotice('');
    setFailedUploads([]);
    setSelectedIds(new Set());
    loadSessions();
  };

  const activeExpiryDays = daysUntilExpiry(activeSession?.previews_expire_at);
  const hasActiveSecondaryFilters = minRating > 0 || Boolean(colorFilter) || softOnly;
  const selectedPhotoObjects = useMemo(
    () => filteredPhotos.filter((p) => selectedIds.has(p.id)),
    [filteredPhotos, selectedIds]
  );

  const getZoomStyle = (slot = 'A', photoId = null) => {
    const angle = photoId ? (rotations[photoId] || 0) : 0;
    if (!zoomed && !angle) return undefined;
    const activePan = (slot === 'B' && !syncPanLock) ? panOffsetB : panOffset;
    const parts = [];
    if (zoomed) parts.push(`translate(${activePan.x}px, ${activePan.y}px) scale(${zoomScale})`);
    if (angle) parts.push(`rotate(${angle}deg)`);
    return {
      transform: parts.join(' '),
      ...(zoomed ? { transformOrigin: `${zoomOrigin.x}% ${zoomOrigin.y}%` } : {}),
    };
  };
  const zoomStyle = getZoomStyle('A', currentPhoto?.id);

  const renderPhotoPlaceholder = (photo) => (
    <div className="cull-cleared-placeholder">
      <Icon name="info" size={24} />
      <strong>Preview cleared from R2</strong>
      <span>{photo.filename}</span>
      <small>Flags, rating &amp; export remain intact. Drop the original folder again anytime to re-attach previews.</small>
    </div>
  );

  const renderComparePane = (photo, slot, otherPhoto) => {
    if (!photo) {
      return (
        <div className="cull-compare-pane is-empty">
          <span>No second photo to compare</span>
        </div>
      );
    }
    const isSoft = photo.sharpness !== null && photo.sharpness !== undefined && photo.sharpness < SOFT_SHARPNESS_THRESHOLD;
    const isSharper = (
      photo.sharpness !== null && photo.sharpness !== undefined
      && otherPhoto?.sharpness !== null && otherPhoto?.sharpness !== undefined
      && photo.sharpness > otherPhoto.sharpness * 1.12
    );
    const exifLine = formatExifSummary(photo.exif, photo.captured_at);
    return (
      <div className={`cull-compare-pane is-${photo.status || 'unflagged'}`}>
        <div
          className={`cull-compare-stage ${zoomed ? 'is-zoomed' : ''}`}
          onDoubleClick={handleStageDoubleClick}
          onWheel={handleStageWheel}
          onTouchStart={handleStageTouchStartZoom}
          onTouchMove={handleStageTouchMoveZoom}
          onTouchEnd={handleStageTouchEndZoom}
          onTouchCancel={handleStageTouchEndZoom}
          onPointerDown={(e) => handlePanPointerDown(e, slot)}
          onPointerMove={handlePanPointerMove}
          onPointerUp={handlePanPointerUp}
          onPointerCancel={handlePanPointerUp}
        >
          {photo.imageUrl ? (
            <img
              src={photo.imageUrl}
              alt={photo.filename}
              className="cull-compare-img"
              style={getZoomStyle(slot, photo.id)}
              draggable={false}
            />
          ) : renderPhotoPlaceholder(photo)}
          <div className="cull-overlay-top">
            <span className="cull-slot-tag">{slot}</span>
            {photo.status === 'picked' ? <span className="cull-status-badge is-picked">Picked</span> : null}
            {photo.status === 'rejected' ? <span className="cull-status-badge is-rejected">Rejected</span> : null}
            {photo.rating > 0 ? <span className="cull-status-badge is-star">{'★'.repeat(photo.rating)}</span> : null}

            {isSharper ? <span className="cull-status-badge is-sharp">Sharper</span> : null}
            {isSoft ? <span className="cull-status-badge is-soft">Soft?</span> : null}
          </div>
        </div>
        <div className="cull-compare-bar">
          <div className="cull-compare-info">
            <strong className="cull-photo-name">{stripFileExtension(photo.filename)}</strong>
            {showExif && exifLine ? <span className="cull-exif-mini">{exifLine}</span> : null}
          </div>
          <div className="cull-compare-actions">
            {slot === 'B' ? (
              <>
                <button type="button" className="cull-mini-btn" onClick={() => cycleCompareRight(-1)} title="Previous B">
                  <Icon name="back" size={13} />
                </button>
                <button type="button" className="cull-mini-btn" onClick={() => cycleCompareRight(1)} title="Next B">
                  <Icon name="next" size={13} />
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={`cull-mini-btn is-reject ${photo.status === 'rejected' ? 'is-active' : ''}`}
              onClick={() => mutatePhoto(photo, { status: 'rejected', rating: 0 })}
              title="Reject & clear rating (X)"
            >
              <Icon name="x" size={13} />
            </button>
            {otherPhoto ? (
              <button
                type="button"
                className="cull-btn cull-btn-primary cull-btn-xs"
                onClick={() => handleCompareChoose(photo, otherPhoto)}
              >
                Keep {slot}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`cull-app ${theme === 'dark' ? 'is-dark' : 'is-light'}${fullBleed && activeSession && viewMode !== 'grid' ? ' is-full-bleed' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className="cull-topbar">
        <div className="cull-topbar-left">
          {activeSession ? (
            <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={backToSessions} title="Back to Events">
              <Icon name="back" size={18} />
            </button>
          ) : null}
          <div className="cull-brand">
            <span className="cull-brand-title">{activeSession ? activeSession.title : 'StarShots Culling'}</span>
            {activeSession ? (
              <span className="cull-brand-sub">
                {activeSession.isDraft && counts.total === 0
                  ? 'Linked to /db · session auto-creates on first upload'
                  : (
                    <>
                      {counts.total} files · {counts.picked} picked ({counts.keepRate}%) · {counts.rejected} rejected · {counts.unflagged} left
                      {velocityPerHour ? ` · ~${velocityPerHour}/hr` : ''}
                    </>
                  )}
              </span>
            ) : (
              <span className="cull-brand-sub">Private Admin Culling · Cloud R2 (30-day auto-clear)</span>
            )}
          </div>
        </div>
        <div className="cull-topbar-right">
          {!activeSession ? (
            <>
              <a className="cull-btn cull-btn-ghost" href="/db">Database</a>
              <button
                type="button"
                className="cull-btn cull-btn-ghost"
                disabled={cleaningR2}
                onClick={handleRunR2Cleanup}
                title="Sweep expired 30-day R2 previews and orphan files older than 24h"
              >
                {cleaningR2 ? 'Cleaning…' : 'Clean R2'}
              </button>
              <button type="button" className="cull-btn cull-btn-primary" onClick={() => setCreateOpen(true)}>
                <Icon name="plus" size={15} />
                <span>New Event</span>
              </button>
            </>
          ) : (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={CULL_FILE_ACCEPT}
                multiple
                hidden
                onChange={handleFilesSelected}
              />
              <input
                ref={folderInputRef}
                type="file"
                webkitdirectory=""
                directory=""
                multiple
                hidden
                onChange={handleFilesSelected}
              />
              {(() => {
                const createLinkHref = buildDeliveryLinkHref(activeSession);
                return createLinkHref ? (
                  <a
                    className="cull-btn cull-btn-ghost cull-hide-sm"
                    href={createLinkHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Create Delivery Link in /l (auto-links back to this cull session)"
                  >
                    Create Link →
                  </a>
                ) : null;
              })()}
              <span className={`cull-sync-pill ${pendingSync > 0 ? 'is-saving' : ''}`} title="Cloud sync status">
                {activeSession.isDraft ? 'Draft' : (pendingSync > 0 ? 'Saving…' : 'Saved')}
              </span>
              <button
                type="button"
                className="cull-btn cull-btn-ghost cull-btn-icon"
                disabled={!undoStack.length}
                onClick={handleUndo}
                title={undoStack.length ? `Undo: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)` : 'Nothing to undo (Ctrl+Z)'}
              >
                <Icon name="undo" size={16} />
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-ghost cull-btn-icon"
                disabled={!redoStack.length}
                onClick={handleRedo}
                title={redoStack.length ? `Redo: ${redoStack[redoStack.length - 1].label} (Ctrl+Shift+Z)` : 'Nothing to redo (Ctrl+Shift+Z)'}
                aria-label="Redo"
              >
                <span className="cull-redo-icon" aria-hidden="true">↻</span>
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                title="Upload JPEG/PNG/WebP or Camera RAW (CR3/CR2/NEF/ARW/DNG/RAF)"
              >
                <Icon name="upload" size={15} />
                <span>{uploading ? 'Uploading…' : 'Upload'}</span>
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-ghost cull-hide-sm"
                disabled={uploading}
                onClick={() => folderInputRef.current?.click()}
                title="Upload an entire folder (JPG + RAW supported)"
              >
                <Icon name="folder" size={15} />
                <span>Folder</span>
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-soft"
                disabled={!counts.total}
                onClick={() => {
                  setExportScope(counts.picked > 0 ? 'picked' : 'all');
                  setExportOpen(true);
                }}
              >
                <Icon name="copy" size={15} />
                <span>Export ({counts.picked})</span>
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-ghost cull-btn-icon cull-hide-sm"
                onClick={() => setShortcutsOpen(true)}
                title="Keyboard Shortcuts (?)"
              >
                <Icon name="help" size={16} />
              </button>
            </>
          )}
          <button
            type="button"
            className="cull-btn cull-btn-ghost cull-btn-icon"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
        </div>
      </header>

      {error ? (
        <div className="cull-banner is-error">
          <span>{error}</span>
          <button type="button" className="cull-banner-close" onClick={() => setError('')}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
      {migrationMissing ? (
        <div className="cull-banner is-warn">
          Database tables for <code>/cull</code> are not created yet. Run <code>db-migration-part-19.sql</code> and <code>db-migration-part-20.sql</code> in Supabase first.
        </div>
      ) : upgradeMigrationMissing ? (
        <div className="cull-banner is-info">
          <span>Run <code>db-migration-part-20.sql</code> in Supabase to enable star ratings, color labels, fast thumbnails, EXIF sort, and 30-day R2 auto-clear tracking.</span>
          <button type="button" className="cull-banner-close" onClick={() => setUpgradeMigrationMissing(false)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : linkMigrationMissing ? (
        <div className="cull-banner is-info">
          <span>Run <code>db-migration-part-21.sql</code> in Supabase to enable <code>/db</code> event linking and live Cull status badges.</span>
          <button type="button" className="cull-banner-close" onClick={() => setLinkMigrationMissing(false)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}

      {!activeSession ? (
        <main className="cull-home">
          {loadingSessions ? (
            <div className="cull-empty">Loading culling sessions…</div>
          ) : !sessions.length && !readyEvents.length ? (
            <div className="cull-empty">
              <p>No culling sessions yet.</p>
              <button type="button" className="cull-btn cull-btn-primary" onClick={() => setCreateOpen(true)}>
                <Icon name="plus" size={15} />
                <span>Create First Event</span>
              </button>
            </div>
          ) : (
            <>
              {sessions.length > 0 ? (
                <section className="cull-home-section">
                  {readyEvents.length > 0 ? (
                    <div className="cull-section-head">
                      <h2 className="cull-section-title">Active Sessions</h2>
                      <span className="cull-section-count">{sessions.length}</span>
                    </div>
                  ) : null}
                  <div className="cull-session-grid">
              {sessions.map((session) => {
                const reviewed = (session.picked || 0) + (session.rejected || 0);
                const pct = session.total > 0 ? Math.round((reviewed / session.total) * 100) : 0;
                const keepPct = reviewed > 0 ? Math.round(((session.picked || 0) / reviewed) * 100) : null;
                const missingCount = session.missing_count !== null && session.missing_count !== undefined
                  ? Number(session.missing_count)
                  : summarizeSessionSequence(session.filenames || []).missingCount;
                const expDays = daysUntilExpiry(session.previews_expire_at);
                const previewsCleared = session.total > 0 && session.previews === 0 && session.previews_cleared_at;
                return (
                  <article key={session.id} className="cull-session-card">
                    <div className="cull-session-head">
                      <div>
                        <h2 className="cull-session-title">{session.title}</h2>
                        <div className="cull-session-meta">
                          <span>{session.total} files</span>
                          <span>·</span>
                          <span className="is-picked">{session.picked} picked</span>
                          {keepPct !== null ? <span className="is-picked">({keepPct}%)</span> : null}
                          <span>·</span>
                          <span className="is-rejected">{session.rejected} rejected</span>
                          <span>·</span>
                          <span>{session.unflagged} left</span>
                        </div>
                      </div>
                      <div className="cull-session-pills">
                        {session.total > 0 ? (
                          <span className={`cull-pill ${missingCount > 0 ? 'is-warn' : 'is-ok'}`}>
                            {missingCount > 0 ? `Missing ${missingCount}` : 'Complete'}
                          </span>
                        ) : (
                          <span className="cull-pill">Empty</span>
                        )}
                        {previewsCleared ? (
                          <span className="cull-pill">R2 Cleared</span>
                        ) : expDays !== null ? (
                          <span className={`cull-pill ${expDays <= 5 ? 'is-warn' : ''}`} title="R2 previews auto-clear after 30 days (pick list stays intact)">
                            {session.bytes > 0 ? `${formatBytes(session.bytes)} · ` : ''}{expDays}d left
                          </span>
                        ) : session.bytes > 0 ? (
                          <span className="cull-pill">{formatBytes(session.bytes)}</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="cull-progress-track">
                      <div className="cull-progress-fill" style={{ width: `${pct}%` }} />
                    </div>

                    <div className="cull-session-foot">
                      <span className="cull-session-bookmark">
                        {session.last_filename
                          ? `Resume at ${stripFileExtension(session.last_filename)}`
                          : `${pct}% reviewed`}
                      </span>
                      <div className="cull-session-actions">
                        <button
                          type="button"
                          className="cull-btn cull-btn-ghost cull-btn-icon"
                          title="Delete Event Session"
                          onClick={() => setConfirmModal({ type: 'delete-session', session, input: '' })}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                        <button
                          type="button"
                          className="cull-btn cull-btn-primary"
                          onClick={() => openSession(session)}
                        >
                          {session.last_filename ? 'Resume' : 'Open'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
                  </div>
                </section>
              ) : null}

              {readyEvents.length > 0 ? (
                <section className="cull-home-section">
                  <div className="cull-section-head">
                    <h2 className="cull-section-title">Ready to Cull (from /db)</h2>
                    <span className="cull-section-count">{readyEvents.length}</span>
                  </div>
                  <div className="cull-ready-grid">
                    {readyEvents.map((ev) => {
                      const badge = formatReadyDateBadge(ev.event_date);
                      return (
                        <article key={ev.key} className="cull-ready-card">
                          <div className="cull-ready-info">
                            <div className="cull-ready-title-row">
                              <h3 className="cull-ready-title">{ev.title}</h3>
                              {badge ? (
                                <span className={`cull-pill ${badge === 'Today' ? 'is-ok' : ''}`}>{badge}</span>
                              ) : null}
                            </div>
                            <span className="cull-ready-meta">
                              {ev.event_date || 'Date TBA'}
                              {ev.delivery_id ? ' · Gallery link ready' : ' · From invoice'}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="cull-btn cull-btn-soft"
                            onClick={() => openLazyDraft(ev)}
                          >
                            Start Culling
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </main>
      ) : (
        <main className="cull-workspace">
          {fullBleed && viewMode !== 'grid' ? (
            <button
              type="button"
              className="cull-fullbleed-exit"
              onClick={() => setFullBleed(false)}
              title="Exit Full-Bleed (Tab / Esc)"
            >
              Exit Full-Bleed · Tab
            </button>
          ) : null}
          {dragActive ? (
            <div className="cull-drop-overlay">
              <div className="cull-drop-card">
                <Icon name="upload" size={32} />
                <strong>Drop photos or folder to upload</strong>
                <span>Supports JPG, PNG, WebP, HEIC &amp; Camera RAW (CR3, CR2, NEF, ARW, DNG, RAF)</span>
              </div>
            </div>
          ) : null}

          {uploadProgress ? (
            <div className="cull-upload-bar">
              <div className="cull-upload-bar-text">
                <span>
                  Uploading {uploadProgress.done} / {uploadProgress.total}
                  {uploadProgress.activeFile ? ` · ${uploadProgress.activeFile}` : ''}
                  {uploadProgress.skipped > 0 ? ` · ${uploadProgress.skipped} skipped` : ''}
                  {uploadProgress.failed > 0 ? ` · ${uploadProgress.failed} failed` : ''}
                </span>
                <div className="cull-upload-bar-right">
                  <strong>{Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%</strong>
                  <button
                    type="button"
                    className="cull-link-btn is-danger"
                    onClick={() => { uploadAbortRef.current = true; }}
                  >
                    Stop
                  </button>
                </div>
              </div>
              <div className="cull-progress-track">
                <div
                  className="cull-progress-fill"
                  style={{ width: `${Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%` }}
                />
              </div>
            </div>
          ) : null}

          {uploadNotice ? (
            <div className="cull-banner is-info">
              <span>{uploadNotice}</span>
              <button type="button" className="cull-banner-close" onClick={() => setUploadNotice('')}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ) : null}

          {failedUploads.length > 0 && !uploading ? (
            <div className="cull-failed-bar">
              <div className="cull-failed-head">
                <span>{failedUploads.length} file{failedUploads.length === 1 ? '' : 's'} failed to upload.</span>
                <div className="cull-failed-actions">
                  <button type="button" className="cull-link-btn" onClick={() => setShowFailedList((v) => !v)}>
                    {showFailedList ? 'Hide details' : 'Details'}
                  </button>
                  <button
                    type="button"
                    className="cull-btn cull-btn-soft cull-btn-xs"
                    onClick={() => runUploadBatch(failedUploads.map((f) => f.file), { isRetry: true })}
                  >
                    <Icon name="refresh" size={13} />
                    <span>Retry Failed ({failedUploads.length})</span>
                  </button>
                  <button type="button" className="cull-banner-close" onClick={() => setFailedUploads([])}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
              </div>
              {showFailedList ? (
                <ul className="cull-failed-list">
                  {failedUploads.slice(0, 30).map((item, idx) => (
                    <li key={`${item.file.name}-${idx}`}>
                      <code>{item.file.name}</code> — {item.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {counts.total > 0 && counts.unflagged === 0 ? (
            <div className="cull-complete-bar">
              <div>
                <strong>Culling complete!</strong>
                <span>
                  {counts.picked} picked ({counts.keepRate}% keep rate) · {counts.rejected} rejected
                  {velocityPerHour ? ` · ~${velocityPerHour} photos/hr` : ''}
                </span>
              </div>
              <button
                type="button"
                className="cull-btn cull-btn-primary"
                onClick={() => {
                  setExportScope(counts.picked > 0 ? 'picked' : 'all');
                  setExportOpen(true);
                }}
              >
                <Icon name="download" size={15} />
                <span>Export {counts.picked} Picked</span>
              </button>
            </div>
          ) : null}

          {baseFilenameSorted.length > 0 ? (
            <section className="cull-sequence-bar">
              <div className="cull-sequence-summary">
                <div className="cull-sequence-groups">
                  {sequenceGroups.map((g) => (
                    <div key={g.key} className="cull-seq-item">
                      <strong>{g.prefix}</strong>
                      {g.rangeLabel ? <span>{g.rangeLabel}</span> : null}
                      <span className="cull-seq-muted">· {g.count} files</span>
                      {g.missingCount > 0 ? (
                        <span className="cull-pill is-warn">
                          Missing {g.missingCount} ({g.missingRanges.slice(0, 3).map((r) => r.label).join(', ')}{g.missingRanges.length > 3 ? '…' : ''})
                        </span>
                      ) : (
                        <span className="cull-pill is-ok">Complete</span>
                      )}
                    </div>
                  ))}
                  {counts.previews > 0 ? (
                    <div className="cull-seq-item">
                      <span className="cull-seq-muted">
                        R2: {counts.bytes > 0 ? formatBytes(counts.bytes) : `${counts.previews} previews`}
                        {activeExpiryDays !== null ? ` · auto-clears in ${activeExpiryDays}d` : ' · 30d auto-clear'}
                      </span>
                    </div>
                  ) : (
                    <div className="cull-seq-item">
                      <span className="cull-pill">R2 Previews Cleared · Pick List Intact</span>
                    </div>
                  )}
                </div>
                <div className="cull-seq-actions">
                  <button type="button" className="cull-link-btn" onClick={() => setShowLog((v) => !v)}>
                    {showLog ? 'Hide Log' : `Log (${baseFilenameSorted.length})`}
                  </button>
                  {counts.previews > 0 && activeExpiryDays !== null && !upgradeMigrationMissing ? (
                    <button type="button" className="cull-link-btn" onClick={handleExtendExpiry}>
                      +30d
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="cull-link-btn is-danger"
                    onClick={() => setConfirmModal({
                      type: 'clear-r2',
                      session: activeSession,
                      mode: upgradeMigrationMissing || counts.previews === 0 ? 'delete-all' : 'previews-only',
                      input: '',
                    })}
                  >
                    Clear R2
                  </button>
                </div>
              </div>
              {showLog ? (
                <div className="cull-seq-log">
                  {sequenceGroups.map((g) => (
                    <div key={g.key} className="cull-seq-log-group">
                      <div className="cull-seq-log-title">
                        {g.prefix} {g.rangeLabel} ({g.count})
                      </div>
                      <div className="cull-seq-log-list">
                        {g.entries.map((entry) => (
                          <span
                            key={entry.id}
                            className={`cull-seq-log-chip ${entry.type === 'missing' ? 'is-missing' : ''}`}
                          >
                            {entry.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="cull-controls">
            <div className="cull-controls-row">
              <div className="cull-filter-tabs" role="tablist">
                {[
                  { key: 'all', label: `All (${counts.total})` },
                  { key: 'unflagged', label: `Left (${counts.unflagged})` },
                  { key: 'picked', label: `Rated (${counts.picked})` },
                  { key: 'rejected', label: `Rejected (${counts.rejected})` },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab.key}
                    className={`cull-tab ${filter === tab.key ? 'is-active' : ''}`}
                    onClick={() => setFilter(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="cull-control-right">
                <select
                  className="cull-sort-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Sort photos"
                >
                  <option value="filename">Sort: Filename</option>
                  <option value="captured">Sort: Capture Time</option>
                  <option value="rating">Sort: Rating ↓</option>
                  <option value="sharpness">Sort: Sharpness ↓</option>
                </select>
                <label className="cull-autonext-toggle">
                  <input
                    type="checkbox"
                    checked={autoNext}
                    onChange={(e) => setAutoNext(e.target.checked)}
                  />
                  <span>Auto-Next</span>
                </label>
                <div className="cull-view-switch">
                  <button
                    type="button"
                    className={viewMode === 'single' ? 'is-active' : ''}
                    onClick={() => { setViewMode('single'); resetZoom(); }}
                    title="Single View (G)"
                  >
                    <Icon name="single" size={14} />
                    <span>Single</span>
                  </button>
                  <button
                    type="button"
                    className={viewMode === 'compare' ? 'is-active' : ''}
                    onClick={() => { setViewMode('compare'); resetZoom(); }}
                    title="Side-by-Side Compare (C)"
                  >
                    <Icon name="compare" size={14} />
                    <span>Compare</span>
                  </button>
                  <button
                    type="button"
                    className={viewMode === 'grid' ? 'is-active' : ''}
                    onClick={() => { setViewMode('grid'); resetZoom(); }}
                    title="Grid View (G)"
                  >
                    <Icon name="grid" size={14} />
                    <span>Grid</span>
                  </button>
                </div>
              </div>
            </div>

            {counts.total > 0 ? (
              <div className="cull-subfilters">
                <div className="cull-chip-group">
                  {[0, 1, 2, 3, 4, 5].map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`cull-chip ${minRating === r ? 'is-active' : ''}`}
                      onClick={() => {
                        setMinRating(r);
                        if (r > 0 && (filter === 'rejected' || filter === 'unflagged')) {
                          setFilter('all');
                        }
                      }}
                    >
                      {r === 0 ? 'Any ★' : r === 5 ? '5★' : `${r}★+`}
                    </button>
                  ))}
                </div>
                {counts.soft > 0 ? (
                  <>
                    <button
                      type="button"
                      className={`cull-chip ${softOnly ? 'is-active is-warn' : ''}`}
                      onClick={() => setSoftOnly((v) => !v)}
                      title="Show potentially soft / out-of-focus shots"
                    >
                      Soft? ({counts.soft})
                    </button>
                    {softOnly ? (() => {
                      const softTargets = filteredPhotos.filter((p) => p.status !== 'rejected');
                      return softTargets.length > 0 ? (
                        <button
                          type="button"
                          className="cull-btn cull-btn-danger cull-btn-xs"
                          onClick={() => mutatePhotosBatch(
                            softTargets,
                            { status: 'rejected', rating: 0 },
                            { label: `Rejected ${softTargets.length} soft photos` }
                          )}
                          title="Reject all currently shown soft photos (Undoable with Ctrl+Z)"
                        >
                          <Icon name="x" size={12} />
                          <span>Reject All Soft ({softTargets.length})</span>
                        </button>
                      ) : null;
                    })() : null}
                  </>
                ) : null}
                {hasActiveSecondaryFilters ? (
                  <button
                    type="button"
                    className="cull-link-btn"
                    onClick={() => { setMinRating(0); setColorFilter(''); setSoftOnly(false); }}
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>

          {loadingPhotos ? (
            <div className="cull-empty">Loading photos…</div>
          ) : !baseFilenameSorted.length ? (
            <div className="cull-empty cull-empty-drop">
              <Icon name="upload" size={32} />
              <p>Drop event photos or a folder here — JPG, WebP, HEIC &amp; Camera RAW (CR3/CR2/NEF/ARW/DNG/RAF).</p>
              <div className="cull-empty-actions">
                <button
                  type="button"
                  className="cull-btn cull-btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="upload" size={15} />
                  <span>Upload Photos</span>
                </button>
                <button
                  type="button"
                  className="cull-btn cull-btn-soft"
                  onClick={() => folderInputRef.current?.click()}
                >
                  <Icon name="folder" size={15} />
                  <span>Upload Folder</span>
                </button>
              </div>
            </div>
          ) : !filteredPhotos.length ? (
            <div className="cull-empty">
              <p>No photos match the current filters.</p>
              <button
                type="button"
                className="cull-btn cull-btn-soft"
                onClick={() => { setFilter('all'); setMinRating(0); setColorFilter(''); setSoftOnly(false); }}
              >
                Show All ({counts.total})
              </button>
            </div>
          ) : viewMode === 'compare' && currentPhoto ? (
            <section className="cull-compare-wrap">
              <div className="cull-compare-grid">
                {renderComparePane(currentPhoto, 'A', compareRightPhoto)}
                {renderComparePane(compareRightPhoto, 'B', currentPhoto)}
              </div>
              <div className="cull-compare-toolbar">
                <div className="cull-compare-toolbar-left">
                  <button type="button" className="cull-btn cull-btn-soft cull-btn-xs" onClick={() => goRelative(-1)} disabled={currentIndex <= 0}>
                    <Icon name="back" size={14} /> Prev A
                  </button>
                  <button type="button" className="cull-btn cull-btn-soft cull-btn-xs" onClick={() => goRelative(1)} disabled={currentIndex >= filteredPhotos.length - 1}>
                    Next A <Icon name="next" size={14} />
                  </button>
                  {compareRightPhoto ? (
                    <button
                      type="button"
                      className="cull-btn cull-btn-ghost cull-btn-xs"
                      onClick={() => {
                        const oldA = currentPhoto.id;
                        setCurrentPhotoId(compareRightPhoto.id);
                        setCompareRightId(oldA);
                      }}
                    >
                      Swap A ↔ B
                    </button>
                  ) : null}
                </div>
                <div className="cull-compare-toolbar-right">
                  <div className="cull-zoom-pills" role="group" aria-label="Zoom level">
                    {CULL_ZOOM_LEVELS.map((lvl) => (
                      <button
                        key={lvl.key}
                        type="button"
                        className={`cull-zoom-pill ${Math.abs(zoomScale - lvl.scale) < 0.08 ? 'is-active' : ''}`}
                        onClick={() => setZoomLevel(lvl.scale)}
                      >
                        {lvl.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`cull-btn cull-btn-xs ${syncPanLock ? 'cull-btn-primary' : 'cull-btn-soft'}`}
                    onClick={() => {
                      setSyncPanLock((locked) => {
                        if (!locked) setPanOffsetB(panOffset);
                        return !locked;
                      });
                    }}
                    title="Toggle synchronized panning across A and B panes"
                  >
                    {syncPanLock ? 'Sync Pan: Locked' : 'Sync Pan: Free'}
                  </button>
                  <button
                    type="button"
                    className={`cull-btn cull-btn-xs ${showFilmstrip ? 'cull-btn-soft' : 'cull-btn-ghost'}`}
                    onClick={() => setShowFilmstrip((v) => !v)}
                  >
                    <Icon name="film" size={14} />
                  </button>
                </div>
              </div>
            </section>
          ) : viewMode === 'single' && currentPhoto ? (
            <section className="cull-single">
              <div
                className={`cull-stage ${zoomed ? 'is-zoomed' : ''}`}
                onTouchStart={(e) => {
                  if (zoomed || e.touches.length !== 1) return;
                  touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }}
                onTouchEnd={(e) => {
                  if (zoomed || !touchStartRef.current) return;
                  const t = e.changedTouches[0];
                  const dx = t.clientX - touchStartRef.current.x;
                  const dy = t.clientY - touchStartRef.current.y;
                  touchStartRef.current = null;
                  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    if (dx < 0) goRelative(1);
                    else goRelative(-1);
                  }
                }}
              >
                {currentIndex > 0 && !zoomed ? (
                  <button
                    type="button"
                    className="cull-nav-arrow is-prev"
                    onClick={() => goRelative(-1)}
                    aria-label="Previous photo"
                  >
                    <Icon name="back" size={18} />
                  </button>
                ) : null}

                <div
                  className={`cull-stage-img-wrap is-${currentPhoto.status || 'unflagged'}`}
                  onDoubleClick={handleStageDoubleClick}
                  onWheel={handleStageWheel}
                  onTouchStart={handleStageTouchStartZoom}
                  onTouchMove={handleStageTouchMoveZoom}
                  onTouchEnd={handleStageTouchEndZoom}
                  onTouchCancel={handleStageTouchEndZoom}
                  onPointerDown={(e) => handlePanPointerDown(e, 'A')}
                  onPointerMove={handlePanPointerMove}
                  onPointerUp={handlePanPointerUp}
                  onPointerCancel={handlePanPointerUp}
                >
                  {currentPhoto.imageUrl ? (
                    <img
                      src={currentPhoto.imageUrl}
                      alt={currentPhoto.filename}
                      className={`cull-stage-img ${zoomed ? 'is-zoomed' : ''}`}
                      style={zoomStyle}
                      draggable={false}
                    />
                  ) : renderPhotoPlaceholder(currentPhoto)}

                  <div className="cull-overlay-top">
                    {currentPhoto.status === 'picked' ? (
                      <span className="cull-status-badge is-picked">Picked</span>
                    ) : currentPhoto.status === 'rejected' ? (
                      <span className="cull-status-badge is-rejected">Rejected</span>
                    ) : null}
                    {currentPhoto.rating > 0 ? (
                      <span className="cull-status-badge is-star">{'★'.repeat(currentPhoto.rating)}</span>
                    ) : null}

                    {currentPhoto.sharpness !== null && currentPhoto.sharpness !== undefined && currentPhoto.sharpness < SOFT_SHARPNESS_THRESHOLD ? (
                      <span className="cull-status-badge is-soft" title={`Sharpness score ${currentPhoto.sharpness} (may be soft/blurred)`}>
                        Soft?
                      </span>
                    ) : null}
                  </div>

                  {currentBurst ? (
                    <div className="cull-burst-pill" onClick={(e) => e.stopPropagation()}>
                      <Icon name="layers" size={13} />
                      <span>Burst {currentBurst.index}/{currentBurst.size}</span>
                      <button
                        type="button"
                        className="cull-burst-btn"
                        onClick={() => {
                          const nextInBurst = currentBurst.photoIds.find((id) => id !== currentPhoto.id);
                          if (nextInBurst) setCompareRightId(nextInBurst);
                          setViewMode('compare');
                        }}
                      >
                        Compare
                      </button>
                      <button
                        type="button"
                        className="cull-burst-btn is-accent"
                        onClick={handleKeepBestInBurst}
                        title="Pick this frame and reject the other frames in this burst"
                      >
                        Keep Best
                      </button>
                    </div>
                  ) : null}
                </div>

                {currentIndex < filteredPhotos.length - 1 && !zoomed ? (
                  <button
                    type="button"
                    className="cull-nav-arrow is-next"
                    onClick={() => goRelative(1)}
                    aria-label="Next photo"
                  >
                    <Icon name="next" size={18} />
                  </button>
                ) : null}
              </div>

              <div className="cull-single-footer">
                <div className="cull-photo-meta">
                  <div className="cull-photo-meta-top">
                    <span className="cull-photo-counter">{currentIndex + 1} / {filteredPhotos.length}</span>
                    <strong className="cull-photo-name">{stripFileExtension(currentPhoto.filename)}</strong>
                  </div>
                  {showExif ? (
                    <span className="cull-exif-line">
                      {formatExifSummary(currentPhoto.exif, currentPhoto.captured_at) || 'No EXIF'}
                      {currentPhoto.sharpness !== null && currentPhoto.sharpness !== undefined ? ` · Sharp ${currentPhoto.sharpness}` : ''}
                    </span>
                  ) : null}
                </div>

                <div className="cull-pro-ratings">
                  <div className="cull-star-row" role="group" aria-label="Star rating (keys 1-5 to keep, 0 to clear)">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = Number(currentPhoto.rating || 0) >= star;
                      return (
                        <button
                          key={star}
                          type="button"
                          className={`cull-star-btn ${active ? 'is-active' : ''}`}
                          onClick={() => {
                            const nextR = Number(currentPhoto.rating || 0) === star ? 0 : star;
                            mutatePhoto(
                              currentPhoto,
                              nextR > 0 ? { rating: nextR, status: 'picked' } : { rating: 0, status: 'unflagged' },
                              { shouldAdvance: nextR > 0 && autoNext }
                            );
                          }}
                          title={`Rate ${star}★ (Key ${star})`}
                        >
                          <Icon name={active ? 'star' : 'star-outline'} size={16} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="cull-action-bar">
                  <button
                    type="button"
                    className={`cull-action-btn is-reject ${currentPhoto.status === 'rejected' ? 'is-active' : ''}`}
                    onClick={() => mutatePhoto(currentPhoto, { status: 'rejected', rating: 0 }, { shouldAdvance: autoNext })}
                  >
                    <Icon name="x" size={16} />
                    <span>Reject</span>
                    <kbd>X</kbd>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-unflag ${currentPhoto.status === 'unflagged' ? 'is-active' : ''}`}
                    onClick={() => mutatePhoto(currentPhoto, { status: 'unflagged', rating: 0 }, { shouldAdvance: false })}
                  >
                    <span>Unflag</span>
                    <kbd>U</kbd>
                  </button>
                  <div className="cull-zoom-pills cull-zoom-pills--bar" role="group" aria-label="Zoom level">
                    {CULL_ZOOM_LEVELS.map((lvl) => (
                      <button
                        key={lvl.key}
                        type="button"
                        className={`cull-zoom-pill ${Math.abs(zoomScale - lvl.scale) < 0.08 ? 'is-active' : ''}`}
                        onClick={() => setZoomLevel(lvl.scale)}
                        title={`Zoom ${lvl.label} (Z cycles)`}
                      >
                        {lvl.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="cull-action-btn is-zoom cull-hide-sm"
                    onClick={() => rotatePhoto(currentPhoto.id, -90)}
                    title="Rotate Left ([)"
                    aria-label="Rotate Left"
                  >
                    <span>↺</span>
                  </button>
                  <button
                    type="button"
                    className="cull-action-btn is-zoom cull-hide-sm"
                    onClick={() => rotatePhoto(currentPhoto.id, 90)}
                    title="Rotate Right (])"
                    aria-label="Rotate Right"
                  >
                    <span>↻</span>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-zoom cull-hide-sm ${fullBleed ? 'is-active' : ''}`}
                    onClick={() => setFullBleed((v) => !v)}
                    title="Full-Bleed Mode (Tab)"
                    aria-label="Toggle Full-Bleed"
                  >
                    <span>⛶</span>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-zoom cull-hide-sm ${showFilmstrip ? 'is-active' : ''}`}
                    onClick={() => setShowFilmstrip((v) => !v)}
                    title="Toggle Filmstrip (F)"
                  >
                    <Icon name="film" size={16} />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section className="cull-grid-wrap">
              {selectedIds.size > 0 ? (
                <div className="cull-batch-toolbar">
                  <div className="cull-batch-toolbar-left">
                    <strong>{selectedIds.size} selected</strong>
                    <button
                      type="button"
                      className="cull-link-btn"
                      onClick={() => setSelectedIds(new Set(filteredPhotos.map((p) => p.id)))}
                    >
                      Select all ({filteredPhotos.length})
                    </button>
                    <button
                      type="button"
                      className="cull-link-btn"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="cull-batch-toolbar-actions">
                    <div className="cull-star-row">
                      {[1, 2, 3, 4, 5].map((r) => (
                        <button
                          key={r}
                          type="button"
                          className="cull-star-btn is-batch"
                          onClick={() => mutatePhotosBatch(selectedPhotoObjects, { rating: r, status: 'picked' }, { label: `Rated ${selectedPhotoObjects.length} photos ${r}★` })}
                          title={`Rate ${r}★ for selected`}
                        >
                          {r}★
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="cull-btn cull-btn-danger cull-btn-xs"
                      onClick={() => mutatePhotosBatch(selectedPhotoObjects, { status: 'rejected', rating: 0 }, { label: `Rejected ${selectedPhotoObjects.length} photos` })}
                    >
                      <Icon name="x" size={13} /> Reject
                    </button>
                    <button
                      type="button"
                      className="cull-btn cull-btn-soft cull-btn-xs"
                      onClick={() => mutatePhotosBatch(selectedPhotoObjects, { status: 'unflagged', rating: 0 }, { label: `Unflagged ${selectedPhotoObjects.length} photos` })}
                    >
                      Unflag
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="cull-grid">
                {filteredPhotos.map((photo) => {
                  const isSelected = selectedIds.has(photo.id);
                  const isSoft = photo.sharpness !== null && photo.sharpness !== undefined && photo.sharpness < SOFT_SHARPNESS_THRESHOLD;
                  return (
                    <div
                      key={photo.id}
                      className={`cull-grid-card is-${photo.status || 'unflagged'} ${photo.id === currentPhotoId ? 'is-current' : ''} ${isSelected ? 'is-selected' : ''}`}
                    >
                      <div className="cull-grid-thumb-wrap">
                        <button
                          type="button"
                          className={`cull-grid-check ${isSelected ? 'is-checked' : ''}`}
                          onClick={(e) => handleGridSelectToggle(photo.id, e)}
                          title="Select (Shift+Click for range)"
                          aria-label={`Select ${photo.filename}`}
                        >
                          {isSelected ? <Icon name="check" size={12} /> : null}
                        </button>

                        {photo.rating > 0 ? (
                          <span className="cull-grid-stars">{'★'.repeat(photo.rating)}</span>
                        ) : null}
                        {isSoft ? <span className="cull-grid-soft">Soft?</span> : null}
                        <button
                          type="button"
                          className="cull-grid-thumb-btn"
                          onClick={(e) => {
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              handleGridSelectToggle(photo.id, e);
                              return;
                            }
                            setCurrentPhotoId(photo.id);
                            setViewMode('single');
                            resetZoom();
                            if (activeSession?.id) scheduleBookmarkSave(activeSession.id, photo.filename);
                          }}
                        >
                          {photo.thumbUrl ? (
                            <img src={photo.thumbUrl} alt={photo.filename} loading="lazy" />
                          ) : (
                            <div className="cull-grid-cleared">Cleared</div>
                          )}
                        </button>
                      </div>
                      <div className="cull-grid-foot">
                        <span className="cull-grid-name">{stripFileExtension(photo.filename)}</span>
                        <div className="cull-grid-quick">
                          <button
                            type="button"
                            className={`cull-mini-btn is-reject ${photo.status === 'rejected' ? 'is-active' : ''}`}
                            onClick={() => mutatePhoto(photo, photo.status === 'rejected' ? { status: 'unflagged', rating: 0 } : { status: 'rejected', rating: 0 })}
                            title="Reject & clear rating"
                          >
                            <Icon name="x" size={12} />
                          </button>
                          <button
                            type="button"
                            className={`cull-mini-btn is-pick ${photo.rating > 0 ? 'is-active' : ''}`}
                            onClick={() => mutatePhoto(photo, photo.rating > 0 ? { rating: 0, status: 'unflagged' } : { rating: 1, status: 'picked' })}
                            title={photo.rating > 0 ? 'Clear rating' : 'Rate 1★'}
                          >
                            <Icon name={photo.rating > 0 ? 'star' : 'star-outline'} size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Bottom Filmstrip for Single & Compare views */}
          {activeSession && filteredPhotos.length > 0 && viewMode !== 'grid' && showFilmstrip ? (
            <div className="cull-filmstrip" role="listbox" aria-label="Photo filmstrip">
              {filteredPhotos.map((photo) => {
                const isActive = photo.id === currentPhoto?.id;
                const isCompareB = viewMode === 'compare' && photo.id === compareRightPhoto?.id;
                return (
                  <button
                    key={photo.id}
                    ref={isActive ? filmstripActiveRef : null}
                    type="button"
                    className={`cull-film-item is-${photo.status || 'unflagged'} ${isActive ? 'is-active' : ''} ${isCompareB ? 'is-compare-b' : ''}`}
                    onClick={(e) => {
                      if (viewMode === 'compare' && !e.altKey) {
                        if (photo.id !== currentPhoto?.id) setCompareRightId(photo.id);
                      } else {
                        setCurrentPhotoId(photo.id);
                        if (viewMode === 'single') resetZoom();
                        if (activeSession?.id) scheduleBookmarkSave(activeSession.id, photo.filename);
                      }
                    }}
                    title={`${stripFileExtension(photo.filename)}${photo.rating ? ` · ${photo.rating}★` : ''}`}
                  >
                    {photo.thumbUrl ? (
                      <img src={photo.thumbUrl} alt="" loading="lazy" />
                    ) : (
                      <span className="cull-film-cleared">{stripFileExtension(photo.filename).slice(-4)}</span>
                    )}

                    {photo.rating > 0 ? <span className="cull-film-star">{photo.rating}★</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </main>
      )}

      {toast ? <div className="cull-toast" role="status">{toast}</div> : null}

      {/* Create Event Modal (preserved intact) */}
      {createOpen ? (
        <div className="cull-modal-backdrop" onClick={() => !creating && setCreateOpen(false)}>
          <div className="cull-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cull-modal-head">
              <h3>New Culling Event</h3>
              <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={() => setCreateOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form className="cull-modal-body" onSubmit={handleCreateSession}>
              {dbEvents.length > 0 ? (
                <label className="cull-field">
                  <span>Pick from Database Events (optional)</span>
                  <select
                    value={selectedEventId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedEventId(val);
                      const found = dbEvents.find((ev) => ev.id === val);
                      if (found) setCustomTitle(found.title);
                    }}
                  >
                    <option value="">— Custom event name —</option>
                    {dbEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="cull-field">
                <span>Event Name</span>
                <input
                  type="text"
                  placeholder="e.g. 261205 Baby Chloe ( 1st Birthday )"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  required
                  autoFocus
                />
              </label>
              <div className="cull-modal-foot">
                <button type="button" className="cull-btn cull-btn-ghost" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="cull-btn cull-btn-primary" disabled={creating || !customTitle.trim()}>
                  {creating ? 'Creating…' : 'Create Session'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Export Modal */}
      {exportOpen ? (
        <div className="cull-modal-backdrop" onClick={() => setExportOpen(false)}>
          <div className="cull-modal cull-export-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cull-modal-head">
              <div>
                <h3>Export ({exportPhotos.length} photos)</h3>
                <p className="cull-modal-sub">XMP sidecars for Lightroom/Capture One, Solid Explorer search, or CSV</p>
              </div>
              <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={() => setExportOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="cull-modal-body">
              <div className="cull-export-section">
                <div className="cull-export-label">What to export</div>
                <div className="cull-chip-group">
                  {[
                    { key: 'picked', label: `Rated (${counts.picked})` },
                    { key: 'star3', label: '★ 3+' },
                    { key: 'star4', label: '★ 4+' },
                    { key: 'star5', label: '★ 5' },
                    { key: 'rejected', label: `Rejected (${counts.rejected})` },
                    { key: 'all', label: `All (${counts.total})` },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`cull-chip ${exportScope === opt.key ? 'is-active' : ''}`}
                      onClick={() => setExportScope(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="cull-export-section">
                <div className="cull-export-label">Pro Sidecars &amp; Spreadsheet</div>
                <div className="cull-export-other">
                  <button
                    type="button"
                    className="cull-btn cull-btn-primary"
                    disabled={!exportPhotos.length}
                    onClick={handleDownloadXmpZip}
                  >
                    <Icon name="download" size={14} />
                    <span>Download XMP ZIP (Lightroom / C1)</span>
                  </button>
                  <button
                    type="button"
                    className="cull-btn cull-btn-soft"
                    disabled={!exportPhotos.length}
                    onClick={handleDownloadCsv}
                  >
                    <Icon name="download" size={14} />
                    <span>Download CSV</span>
                  </button>
                </div>
              </div>

              {solidBatches.length > 0 ? (
                <div className="cull-export-section">
                  <div className="cull-export-label">Solid Explorer Search (<code>A|B|C</code>)</div>
                  <div className="cull-batch-list">
                    {solidBatches.map((batch) => {
                      const key = `solid-${batch.index}`;
                      return (
                        <div key={key} className="cull-batch-row">
                          <div>
                            <strong>
                              {solidBatches.length > 1
                                ? `Batch ${batch.index} (${batch.start}–${batch.end})`
                                : `All ${batch.count} Files`}
                            </strong>
                            <span className="cull-batch-chars">{batch.query.length.toLocaleString()} chars</span>
                          </div>
                          <button
                            type="button"
                            className={`cull-btn ${copiedKey === key ? 'cull-btn-ok' : 'cull-btn-soft'}`}
                            onClick={() => handleCopy(key, batch.query)}
                          >
                            <Icon name={copiedKey === key ? 'check' : 'copy'} size={14} />
                            <span>{copiedKey === key ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="cull-export-section">
                <div className="cull-export-label">Copy Filenames</div>
                <div className="cull-export-other">
                  <button
                    type="button"
                    className={`cull-btn ${copiedKey === 'lines' ? 'cull-btn-ok' : 'cull-btn-soft'}`}
                    disabled={!exportPhotos.length}
                    onClick={() => handleCopy('lines', lineListText)}
                  >
                    <Icon name={copiedKey === 'lines' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'lines' ? 'Copied' : '1 Per Line'}</span>
                  </button>
                  <button
                    type="button"
                    className={`cull-btn ${copiedKey === 'comma' ? 'cull-btn-ok' : 'cull-btn-soft'}`}
                    disabled={!exportPhotos.length}
                    onClick={() => handleCopy('comma', commaListText)}
                  >
                    <Icon name={copiedKey === 'comma' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'comma' ? 'Copied' : 'Comma (Lightroom Filter)'}</span>
                  </button>
                </div>
              </div>

              <textarea
                className="cull-export-preview"
                readOnly
                rows={5}
                value={lineListText}
                placeholder="No photos in this export filter."
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Safe Destructive Confirmation Modal */}
      {confirmModal ? (
        <div className="cull-modal-backdrop" onClick={() => !confirmBusy && setConfirmModal(null)}>
          <div className="cull-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cull-modal-head">
              <h3>{confirmModal.type === 'delete-session' ? 'Delete Culling Session' : 'Clear R2 Storage'}</h3>
              <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={() => !confirmBusy && setConfirmModal(null)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form className="cull-modal-body" onSubmit={handleConfirmExecute}>
              {confirmModal.type === 'clear-r2' ? (
                <>
                  <div className="cull-clear-options">
                    {!upgradeMigrationMissing && counts.previews > 0 ? (
                      <label className={`cull-radio-card ${confirmModal.mode === 'previews-only' ? 'is-active' : ''}`}>
                        <input
                          type="radio"
                          name="clearMode"
                          checked={confirmModal.mode === 'previews-only'}
                          onChange={() => setConfirmModal((m) => ({ ...m, mode: 'previews-only', input: '' }))}
                        />
                        <div>
                          <strong>Free R2 Previews Only (Recommended)</strong>
                          <span>Deletes all preview files from R2 ({formatBytes(counts.bytes)}), while keeping filenames, Picks, Stars, Labels &amp; Exports intact.</span>
                        </div>
                      </label>
                    ) : null}
                    <label className={`cull-radio-card is-danger ${confirmModal.mode === 'delete-all' ? 'is-active' : ''}`}>
                      <input
                        type="radio"
                        name="clearMode"
                        checked={confirmModal.mode === 'delete-all'}
                        onChange={() => setConfirmModal((m) => ({ ...m, mode: 'delete-all', input: '' }))}
                      />
                      <div>
                        <strong>Delete All Photos &amp; Picks</strong>
                        <span>Permanently wipes both R2 previews and every photo record/flag in this session.</span>
                      </div>
                    </label>
                  </div>
                  <label className="cull-field">
                    <span>
                      Type <code>{confirmModal.mode === 'previews-only' ? 'CLEAR' : confirmModal.session.title}</code> to confirm
                    </span>
                    <input
                      type="text"
                      value={confirmModal.input}
                      onChange={(e) => setConfirmModal((m) => ({ ...m, input: e.target.value }))}
                      autoFocus
                    />
                  </label>
                </>
              ) : (
                <>
                  <p className="cull-confirm-desc">
                    This permanently deletes <strong>{confirmModal.session.title}</strong>, all its R2 preview photos, and all pick/rating records.
                  </p>
                  <label className="cull-field">
                    <span>Type <code>{confirmModal.session.title}</code> to confirm</span>
                    <input
                      type="text"
                      value={confirmModal.input}
                      onChange={(e) => setConfirmModal((m) => ({ ...m, input: e.target.value }))}
                      autoFocus
                    />
                  </label>
                </>
              )}
              <div className="cull-modal-foot">
                <button type="button" className="cull-btn cull-btn-ghost" onClick={() => setConfirmModal(null)} disabled={confirmBusy}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="cull-btn cull-btn-danger"
                  disabled={
                    confirmBusy || (
                      confirmModal.type === 'clear-r2' && confirmModal.mode === 'previews-only'
                        ? confirmModal.input.trim().toUpperCase() !== 'CLEAR'
                        : confirmModal.input.trim() !== confirmModal.session.title.trim()
                    )
                  }
                >
                  {confirmBusy ? 'Working…' : confirmModal.type === 'delete-session' ? 'Delete Forever' : 'Clear R2'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Keyboard Shortcuts Cheatsheet Modal */}
      {shortcutsOpen ? (
        <div className="cull-modal-backdrop" onClick={() => setShortcutsOpen(false)}>
          <div className="cull-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cull-modal-head">
              <h3>Keyboard Shortcuts</h3>
              <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={() => setShortcutsOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="cull-modal-body">
              <div className="cull-shortcut-grid">
                <div><kbd>1</kbd>–<kbd>5</kbd><span>Rate 1–5★ &amp; keep (<kbd>0</kbd> clears)</span></div>
                <div><kbd>X</kbd><span>Reject photo &amp; reset rating to 0</span></div>
                <div><kbd>U</kbd><span>Unflag photo &amp; reset rating to 0</span></div>
                <div><kbd>Ctrl</kbd>+<kbd>Z</kbd><span>Undo last single or batch edit</span></div>
                <div><kbd>←</kbd> / <kbd>→</kbd><span>Previous / Next photo</span></div>
                <div><kbd>Space</kbd><span>Next (<kbd>Shift</kbd>+<kbd>Space</kbd> Prev)</span></div>
                <div><kbd>J</kbd><span>Jump to next unflagged (Left)</span></div>
                <div><kbd>Home</kbd>/<kbd>End</kbd><span>First / Last photo</span></div>
                <div><kbd>Z</kbd><span>Toggle 2.2x zoom (double-click to focus)</span></div>
                <div><kbd>C</kbd><span>Compare mode (2-up synced zoom)</span></div>
                <div><kbd>G</kbd><span>Toggle Grid / Single view</span></div>
                <div><kbd>F</kbd><span>Toggle bottom filmstrip</span></div>
                <div><kbd>E</kbd><span>Toggle EXIF info bar</span></div>
                <div><kbd>?</kbd><span>Toggle this cheatsheet</span></div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
