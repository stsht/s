import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  COLOR_GRADING_ZONES,
  HSL_CHANNELS,
  WB_PRESETS,
  createDefaultColorGrading,
  isColorGradingActive,
  normalizeColorGrading,
  WebGLPhotoRenderer,
  computeAutoStraightenFromImage,
  computeAutoWhiteBalanceFromImage,
  computeSkinMatchSettings,
  computeSmartPasteSettings,
  extractCenterSkinLuminanceFromImage,
  extractSkinStatsFromImage,
  sampleImageWhiteBalanceAt,
  sampleSkinStatsAt,
  cloneEditSettings,
  createDefaultEditSettings,
  createPreviewProxy,
  hasActiveEdits,
  renderEditedImageBlob,
} from '../../utils/webglPhotoEngine.js';
import {
  buildXmpFromEditSettings,
  extractXmpFilesFromZip,
  formatSequentialExportName,
  matchXmpEntriesToPhotos,
  parseXmpToEditSettings,
} from '../../utils/xmpPreset.js';
import {
  buildZipArchive,
  cleanCullFilename,
  formatBytes,
  processCullUploadFile,
} from '../../utils/cullMedia.js';
import { notifyDbRefresh } from '../../utils/dbSync.js';
import {
  getHighlightCompressionPreset,
  MAX_HERO_HIGHLIGHTS,
  normalizeHeroHighlights,
  pickEditShuffleCandidates,
  planHighlightUploadBatch,
} from '../../utils/highlights.js';
import {
  applyPendingOpsToPhotos,
  cacheSessionMediaOffline,
  clearOfflineSession,
  enqueuePendingPhotoEdit,
  getAllPendingPhotoEdits,
  listOfflineSavedSessionIds,
  loadOfflineSessionSnapshot,
  loadOfflineSessionsList,
  removePendingPhotoEdit,
  saveOfflineSessionSnapshot,
  saveOfflineSessionsList,
} from '../../utils/editOfflineStore.js';
import { LrSlider } from './LrSlider.jsx';
import { ColorGradingWheel } from './ColorGradingWheel.jsx';
import { FilmstripThumb } from './FilmstripThumb.jsx';
import { ToneCurveEditor } from './ToneCurveEditor.jsx';
import { EditDriveModal } from './EditDriveModal.jsx';
import { createBoundedPrefetchQueue, shouldBypassWebGLRender, withRetry } from '../../utils/exportPipeline.js';

const EXPORT_CHUNK_SIZE = 50;
const EXPORT_LIGHTWEIGHT_CHUNK_SIZE = 400;

function sanitizeExportZipBase(raw = '') {
  return String(raw || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function extFromMimeType(mime = '', fallback = 'jpg') {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webp')) return 'webp';
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  return fallback;
}

function loadImageForSkinAnalysis(url) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
const UPLOAD_CONCURRENCY = 2;
const EDIT_SAVE_DEBOUNCE_MS = 550;
const MAX_UNDO_STACK = 40;

const stripFileExtension = (name = '') => String(name).replace(/\.[^.]+$/, '');
const normalizeFileKey = (name = '') => cleanCullFilename(name).toLowerCase();
const normalizeBaseKey = (name = '') => stripFileExtension(cleanCullFilename(name)).toLowerCase();

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function guessRenamePrefix(filename = '') {
  const base = stripFileExtension(filename);
  const match = base.match(/^([A-Za-z0-9_ ]+?[-_])\d+$/);
  return match ? match[1] : 'IMG-';
}

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function extractEventDateSortKey(ev) {
  const rawDate = String(ev?.event_date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) return rawDate.slice(0, 10);
  const title = String(ev?.title || '').trim();
  const yymmdd = title.match(/^(\d{2})(\d{2})(\d{2})\b/);
  if (yymmdd) return `20${yymmdd[1]}-${yymmdd[2]}-${yymmdd[3]}`;
  return '';
}

function compareEventsNewestFirst(a, b) {
  const ka = extractEventDateSortKey(a);
  const kb = extractEventDateSortKey(b);
  if (ka !== kb) return kb.localeCompare(ka);
  return String(b?.title || '').localeCompare(String(a?.title || ''), undefined, { numeric: true });
}

function isLinkedDbSession(session) {
  return Boolean(session && (session.event_key || session.delivery_id || session.invoice_id || session.client_id));
}

function mapCloudPhotoToState(row) {
  return {
    id: String(row.id),
    cloudId: String(row.id),
    file: null,
    name: String(row.filename || 'photo.jpg'),
    size: Number(row.bytes || 0),
    width: 0,
    height: 0,
    proxyUrl: row.imageUrl || null,
    thumbUrl: row.thumbUrl || row.imageUrl || null,
    proxyBytes: Number(row.bytes || 0),
    hasPreview: Boolean(row.hasPreview && row.imageUrl),
    flag: row.status === 'picked' || row.status === 'rejected' ? row.status : 'unflagged',
    rating: Number.isFinite(Number(row.rating)) ? Number(row.rating) : 0,
    settings: cloneEditSettings(row.edit_settings),
    driveFileId: row.driveFileId || null,
    driveFolderId: row.driveFolderId || null,
    capturedAt: row.captured_at || null,
    isCloud: true,
  };
}

function readUrlDeepLinkParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    return {
      session: String(params.get('session') || '').trim(),
      eventKey: String(params.get('eventKey') || '').trim(),
      deliveryId: String(params.get('deliveryId') || '').trim(),
      invoiceId: String(params.get('invoiceId') || '').trim(),
      clientId: String(params.get('clientId') || '').trim(),
      bookingSessionId: String(params.get('bookingSessionId') || '').trim(),
      title: String(params.get('title') || params.get('clientName') || '').trim(),
    };
  } catch {
    return {
      session: '',
      eventKey: '',
      deliveryId: '',
      invoiceId: '',
      clientId: '',
      bookingSessionId: '',
      title: '',
    };
  }
}

function writeSessionIdToUrl(sessionId, { pushHistory = false } = {}) {
  try {
    const url = new URL(window.location.href);
    for (const key of [
      'session', 'eventKey', 'deliveryId', 'invoiceId', 'clientId',
      'bookingSessionId', 'title', 'clientName', 'clientTitle', 'contact', 'eventDate',
    ]) {
      url.searchParams.delete(key);
    }
    if (sessionId) url.searchParams.set('session', sessionId);
    if (pushHistory && !window.history.state?.ssEditWorkspace) {
      window.history.pushState({ ...(window.history.state || {}), ssEditWorkspace: true }, '', url.toString());
    } else {
      window.history.replaceState(window.history.state || {}, '', url.toString());
    }
  } catch {
    // ignore history errors
  }
}

export function EditPage() {
  const [workspaceMode, setWorkspaceMode] = useState(() => {
    const p = readUrlDeepLinkParams();
    return (p.session || p.eventKey || p.deliveryId || p.invoiceId) ? 'cloud' : 'home';
  }); // 'home' | 'cloud' | 'local'
  const [sessions, setSessions] = useState([]);
  const [readyEvents, setReadyEvents] = useState([]);
  const [dbEvents, setDbEvents] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionKind, setNewSessionKind] = useState('db'); // 'db' | 'test'
  const [selectedDbEventKey, setSelectedDbEventKey] = useState('');
  const [newSessionTitle, setNewSessionTitle] = useState('');
  const [creatingSession, setCreatingSession] = useState(false);
  const [startingEventKey, setStartingEventKey] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingSession, setDeletingSession] = useState(false);
  const [cleaningR2, setCleaningR2] = useState(false);
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'offline' | 'error'
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [offlineSavedIds, setOfflineSavedIds] = useState(() => new Set());
  const [offlineCacheProgress, setOfflineCacheProgress] = useState(null); // { done, total } | null
  const flushingOfflineRef = useRef(false);
  const preloadedImageCacheRef = useRef(new Map()); // url -> decoded HTMLImageElement (capped at 160)

  // Editor & Culling state
  const [photos, setPhotos] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [viewMode, setViewMode] = useState('single'); // 'single' | 'compare' | 'grid'
  const [compareRightId, setCompareRightId] = useState(null);
  const [compareTargetSlot, setCompareTargetSlot] = useState('right'); // 'left' | 'right'
  const [inspectorHidden, setInspectorHidden] = useState(false);
  const [zoomScale, setZoomScale] = useState(1); // 1 | 2 | 3
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'picked' | 'edited' | 'rejected'
  const [starFilterOp, setStarFilterOp] = useState('gte'); // 'gte' | 'eq' | 'lte'
  const [starFilterVal, setStarFilterVal] = useState(0); // 0 = any, 1..5 = star rating filter
  const [starFilterOpen, setStarFilterOpen] = useState(false);
  const [starFilterPos, setStarFilterPos] = useState({ top: 0, left: 0 });
  const starFilterBtnRef = useRef(null);
  const starFilterPopoverRef = useRef(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [activeTab, setActiveTab] = useState('light'); // 'light' | 'color' | 'effects'
  const [activeHslChannel, setActiveHslChannel] = useState('orange');
  const [activeCgZone, setActiveCgZone] = useState('shadows');
  const [pasteAllConfirm, setPasteAllConfirm] = useState(false);
  const pasteAllConfirmTimerRef = useRef(null);
  const [openSections, setOpenSections] = useState(() => {
    const defaults = { basic: true, wb: true, skin: false, hsl: true, presence: true, grain: true, geometry: true };
    try {
      const raw = localStorage.getItem('ss_edit_sections_v1');
      if (raw) return { ...defaults, ...JSON.parse(raw) };
    } catch {
      // Ignore storage errors
    }
    return defaults;
  });
  const toggleSection = useCallback((key) => {
    setOpenSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('ss_edit_sections_v1', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [showOriginal, setShowOriginal] = useState(false);
  const [photoFullscreen, setPhotoFullscreen] = useState(false);
  const [wbPickerActive, setWbPickerActive] = useState(false);
  const [skinPickerActive, setSkinPickerActive] = useState(false);
  const [skinRef, setSkinRef] = useState(null);
  const activeImageRef = useRef(null);
  const [actionHud, setActionHud] = useState(null);
  const holdOriginalRef = useRef(false);
  const hudTimerRef = useRef(null);
  const hudSeqRef = useRef(0);
  const [copiedSettings, setCopiedSettings] = useState(null);
  const [copiedSkinLuma, setCopiedSkinLuma] = useState(null);
  const [smartPasting, setSmartPasting] = useState(false);
  const copySeqRef = useRef(0);
  const [loadProgress, setLoadProgress] = useState(null); // { done, total, skipped, label }
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState('all'); // 'active' | 'picked' | 'selected' | 'all'
  const [exportDestination, setExportDestination] = useState('drive'); // 'drive' | 'zip'
  const [useSequentialRename, setUseSequentialRename] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('LYR-');
  const [renameStart, setRenameStart] = useState(1);
  const [renamePad, setRenamePad] = useState(3);
  const [exportFormat, setExportFormat] = useState('jpeg'); // 'jpeg' | 'webp'
  const [exportMaxEdge, setExportMaxEdge] = useState(0); // 0 = Original, 1200, 1600, 2048
  const [exportQuality, setExportQuality] = useState(0.8);
  const [exportState, setExportState] = useState(null); // { done, total, part }
  const [readyZipParts, setReadyZipParts] = useState([]); // [{ name, url, size, count }]

  const clearReadyZipParts = useCallback(() => {
    setReadyZipParts((prev) => {
      for (const pItem of prev) {
        if (pItem?.url) URL.revokeObjectURL(pItem.url);
      }
      return [];
    });
  }, []);
  const [galleryHighlights, setGalleryHighlights] = useState([]);
  const [galleryMenuOpen, setGalleryMenuOpen] = useState(false);
  const [confirmShuffleHero, setConfirmShuffleHero] = useState(false);
  const [driveModalMode, setDriveModalMode] = useState(null); // null | 'import' | 'rename'
  const [galleryUploading, setGalleryUploading] = useState(null); // { role, done, total }
  const galleryMenuRef = useRef(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef(null);
  const stageSwipeRef = useRef(null);
  const gridDragRef = useRef({
    active: false,
    pointerId: null,
    anchorIdx: -1,
    lastIdx: -1,
    mode: 'add',
    baseSelected: new Set(),
    timer: null,
    startX: 0,
    startY: 0,
    suppressClickUntil: 0,
  });
  const [relinkVersion, setRelinkVersion] = useState(0);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const xmpInputRef = useRef(null);
  const relinkFolderInputRef = useRef(null);
  const relinkFilesInputRef = useRef(null);
  const canvasRef = useRef(null);
  const rendererRef = useRef(null);
  const filmstripRef = useRef(null);
  const lastClickedIdRef = useRef(null);
  const toastTimerRef = useRef(null);
  const deepLinkHandledRef = useRef(false);
  const uploadAbortRef = useRef(false);
  const panDragRef = useRef(null);
  const saveTimersRef = useRef(new Map());
  const localFilesRef = useRef(new Map());
  const photosRef = useRef([]);
  photosRef.current = photos;
  const activeSessionRef = useRef(null);
  activeSessionRef.current = activeSession;
  const workspaceModeRef = useRef(workspaceMode);
  workspaceModeRef.current = workspaceMode;

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 3000);
  }, []);

  const flashActionHud = useCallback((kind, value) => {
    hudSeqRef.current += 1;
    setActionHud({ id: hudSeqRef.current, kind, value });
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setActionHud(null), 740);
  }, []);

  useEffect(() => {
    if (!loadProgress) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [loadProgress]);

  const registerLocalFile = useCallback((file) => {
    if (!file || !file.name) return;
    localFilesRef.current.set(normalizeFileKey(file.name), file);
    localFilesRef.current.set(normalizeBaseKey(file.name), file);
  }, []);

  const findLinkedLocalFile = useCallback((photo) => {
    if (!photo) return null;
    if (photo.file) return photo.file;
    const byExact = localFilesRef.current.get(normalizeFileKey(photo.name));
    if (byExact) return byExact;
    return localFilesRef.current.get(normalizeBaseKey(photo.name)) || null;
  }, []);

  const revokeLocalObjectUrls = useCallback((list) => {
    for (const p of list || []) {
      if (!p.isCloud) {
        if (p.proxyUrl && p.proxyUrl.startsWith('blob:')) URL.revokeObjectURL(p.proxyUrl);
        if (p.thumbUrl && p.thumbUrl !== p.proxyUrl && p.thumbUrl.startsWith('blob:')) {
          URL.revokeObjectURL(p.thumbUrl);
        }
      }
    }
  }, []);

  const loadSessionsList = useCallback(async () => {
    setSessionsLoading(true);
    setError('');
    try {
      const res = await fetch('/api/cull-sessions', { credentials: 'include' });
      if (res.status === 401) {
        setAuthRequired(true);
        setSessions([]);
        setReadyEvents([]);
        setDbEvents([]);
        return { sessions: [], readyEvents: [], events: [], unauthorized: true };
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const nextSessions = Array.isArray(data.sessions) ? data.sessions : [];
      const nextReady = Array.isArray(data.readyEvents) ? data.readyEvents : [];
      const nextEvents = Array.isArray(data.events) ? data.events : [];
      setAuthRequired(false);
      setSessions(nextSessions);
      setReadyEvents(nextReady);
      setDbEvents(nextEvents);
      saveOfflineSessionsList({ sessions: nextSessions, readyEvents: nextReady, events: nextEvents }).catch(() => {});
      listOfflineSavedSessionIds().then(setOfflineSavedIds).catch(() => {});
      return { sessions: nextSessions, readyEvents: nextReady, events: nextEvents, unauthorized: false };
    } catch (err) {
      const cached = await loadOfflineSessionsList().catch(() => null);
      listOfflineSavedSessionIds().then(setOfflineSavedIds).catch(() => {});
      if (cached && (cached.sessions?.length || cached.readyEvents?.length)) {
        setAuthRequired(false);
        setSessions(cached.sessions || []);
        setReadyEvents(cached.readyEvents || []);
        setDbEvents(cached.dbEvents || []);
        setError('Offline mode — showing cached events.');
        return {
          sessions: cached.sessions || [],
          readyEvents: cached.readyEvents || [],
          events: cached.dbEvents || [],
          unauthorized: false,
        };
      }
      setError(err?.message || 'Could not load cloud sessions.');
      return { sessions: [], readyEvents: [], events: [], unauthorized: false };
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const openCloudSession = useCallback(async (sessionId) => {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return;
    setSessionLoading(true);
    setError('');
    const shouldPush = workspaceModeRef.current === 'home';
    setWorkspaceMode('cloud');
    writeSessionIdToUrl(cleanId, { pushHistory: shouldPush });

    try {
      const res = await fetch(`/api/cull-photos?sessionId=${encodeURIComponent(cleanId)}`, {
        credentials: 'include',
      });
      if (res.status === 401) {
        setAuthRequired(true);
        setWorkspaceMode('home');
        writeSessionIdToUrl('');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      revokeLocalObjectUrls(photosRef.current);
      const rawRows = Array.isArray(data.photos) ? data.photos : [];
      const pendingForSession = await getAllPendingPhotoEdits(cleanId).catch(() => []);
      const mapped = applyPendingOpsToPhotos(
        rawRows.map(mapCloudPhotoToState),
        pendingForSession,
        cloneEditSettings,
      );
      const sessObj = data.session || { id: cleanId, title: 'Event Session' };
      saveOfflineSessionSnapshot(cleanId, sessObj, rawRows).catch(() => {});
      setActiveSession(sessObj);
      setPhotos(mapped);
      setActiveId(mapped[0]?.id || null);
      setCompareRightId(mapped[1]?.id || null);
      setSelectedIds(new Set());
      setUndoStack([]);
      setRedoStack([]);
      setZoomScale(1);
      setPanOffset({ x: 0, y: 0 });
      setFilterMode('all');
      setViewMode('single');
      setSyncStatus(pendingForSession.length ? 'offline' : 'saved');
      if (mapped.length > 0) {
        setRenamePrefix(guessRenamePrefix(mapped[0].name));
      }
      if (data.editMigrationMissing) {
        setError('Cloud edit_settings column is not migrated yet. Edits will stay local until migration runs.');
      }
    } catch (err) {
      const snap = await loadOfflineSessionSnapshot(cleanId).catch(() => null);
      if (snap && Array.isArray(snap.photos) && snap.photos.length) {
        revokeLocalObjectUrls(photosRef.current);
        const pendingForSession = await getAllPendingPhotoEdits(cleanId).catch(() => []);
        const mapped = applyPendingOpsToPhotos(
          snap.photos.map(mapCloudPhotoToState),
          pendingForSession,
          cloneEditSettings,
        );
        setActiveSession(snap.session || { id: cleanId, title: 'Event Session' });
        setPhotos(mapped);
        setActiveId(mapped[0]?.id || null);
        setCompareRightId(mapped[1]?.id || null);
        setSelectedIds(new Set());
        setUndoStack([]);
        setRedoStack([]);
        setZoomScale(1);
        setPanOffset({ x: 0, y: 0 });
        setFilterMode('all');
        setViewMode('single');
        setSyncStatus('offline');
        if (mapped.length > 0) setRenamePrefix(guessRenamePrefix(mapped[0].name));
        showToast('Opened cached offline event — edits will auto-sync when online');
      } else {
        setError(err?.message || 'Could not open cloud session.');
        setWorkspaceMode('home');
        writeSessionIdToUrl('');
      }
    } finally {
      setSessionLoading(false);
    }
  }, [revokeLocalObjectUrls]);

  const createAndOpenCloudSession = useCallback(async ({
    title,
    deliveryId = null,
    clientId = null,
    invoiceId = null,
    eventKey = null,
    bookingSessionId = null,
  }) => {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return null;
    const res = await fetch('/api/cull-sessions-create', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: cleanTitle,
        deliveryId: deliveryId || null,
        clientId: clientId || null,
        invoiceId: invoiceId || null,
        eventKey: eventKey || null,
        bookingSessionId: bookingSessionId || null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    notifyDbRefresh('edit-create');
    if (data.session?.id) {
      await openCloudSession(data.session.id);
      return data.session;
    }
    return null;
  }, [openCloudSession]);

  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;

    const params = readUrlDeepLinkParams();
    if (params.session) {
      openCloudSession(params.session);
      return;
    }

    (async () => {
      const loaded = await loadSessionsList();
      if (loaded.unauthorized) return;
      if (params.eventKey || params.deliveryId || params.invoiceId) {
        const existing =
          (params.deliveryId && loaded.sessions.find((s) => String(s.delivery_id || '') === params.deliveryId))
          || (params.eventKey && loaded.sessions.find(
            (s) => String(s.event_key || '') === params.eventKey
              && String(s.booking_session_id || '') === params.bookingSessionId,
          ))
          || (!params.bookingSessionId && params.invoiceId && loaded.sessions.find(
            (s) => String(s.invoice_id || '') === params.invoiceId && !String(s.booking_session_id || ''),
          ))
          || null;

        if (existing?.id) {
          await openCloudSession(existing.id);
          return;
        }
        try {
          setSessionLoading(true);
          await createAndOpenCloudSession({
            title: params.title || 'Untitled Event',
            deliveryId: params.deliveryId || null,
            clientId: params.clientId || null,
            invoiceId: params.invoiceId || null,
            eventKey: params.eventKey || null,
            bookingSessionId: params.bookingSessionId || null,
          });
        } catch (err) {
          setError(err?.message || 'Could not start edit session for this event.');
          setWorkspaceMode('home');
          writeSessionIdToUrl('');
          setSessionLoading(false);
        }
      }
    })();
  }, [loadSessionsList, openCloudSession, createAndOpenCloudSession]);

  // Sorted newest event date first (YYYY-MM-DD desc, fallback YYMMDD title prefix)
  const sortedReadyEvents = useMemo(
    () => [...readyEvents].sort(compareEventsNewestFirst),
    [readyEvents],
  );

  const selectableDbEvents = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const ev of readyEvents) {
      const key = `ready:${ev.key || ev.event_key || ev.delivery_id || ev.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        optionKey: key,
        title: ev.title || ev.client_name || 'Untitled Event',
        event_date: ev.event_date || null,
        session_label: ev.session_label || null,
        delivery_id: ev.delivery_id || null,
        client_id: ev.client_id || null,
        invoice_id: ev.invoice_id || null,
        event_key: ev.event_key || null,
        booking_session_id: ev.booking_session_id || null,
      });
    }
    for (const d of dbEvents) {
      const key = `del:${d.id}`;
      if (seen.has(key)) continue;
      if (out.some((x) => x.delivery_id && String(x.delivery_id) === String(d.id))) continue;
      seen.add(key);
      out.push({
        optionKey: key,
        title: d.title || d.client_name || 'Untitled Event',
        event_date: d.event_date || null,
        session_label: null,
        delivery_id: d.id,
        client_id: d.client_id || null,
        invoice_id: null,
        event_key: d.event_key || null,
        booking_session_id: null,
      });
    }
    out.sort(compareEventsNewestFirst);
    return out;
  }, [readyEvents, dbEvents]);

  const openNewSessionModal = (defaultKind = 'db') => {
    const hasDbChoices = selectableDbEvents.length > 0;
    const nextKind = defaultKind === 'db' && hasDbChoices ? 'db' : 'test';
    setNewSessionKind(nextKind);
    if (nextKind === 'db' && selectableDbEvents[0]) {
      setSelectedDbEventKey(selectableDbEvents[0].optionKey);
      setNewSessionTitle(selectableDbEvents[0].title);
    } else {
      setSelectedDbEventKey('');
      setNewSessionTitle('');
    }
    setNewSessionOpen(true);
  };

  const handleStartReadyEvent = async (ev) => {
    if (!ev || startingEventKey) return;
    const key = ev.key || ev.event_key || ev.delivery_id || ev.title;
    setStartingEventKey(key);
    setError('');
    try {
      const created = await createAndOpenCloudSession({
        title: ev.title || ev.client_name || 'Untitled Event',
        deliveryId: ev.delivery_id || null,
        clientId: ev.client_id || null,
        invoiceId: ev.invoice_id || null,
        eventKey: ev.event_key || null,
        bookingSessionId: ev.booking_session_id || null,
      });
      if (created) showToast(`Started edits for "${created.title}"`);
    } catch (err) {
      setError(err?.message || 'Could not start edits for this event.');
    } finally {
      setStartingEventKey('');
    }
  };

  const handleCreateSession = async (e) => {
    e.preventDefault();
    if (creatingSession) return;
    const chosenDb = newSessionKind === 'db'
      ? selectableDbEvents.find((ev) => ev.optionKey === selectedDbEventKey) || null
      : null;
    const title = (newSessionTitle.trim() || chosenDb?.title || '').trim();
    if (!title) return;

    setCreatingSession(true);
    setError('');
    try {
      const created = await createAndOpenCloudSession({
        title,
        deliveryId: chosenDb?.delivery_id || null,
        clientId: chosenDb?.client_id || null,
        invoiceId: chosenDb?.invoice_id || null,
        eventKey: chosenDb?.event_key || null,
        bookingSessionId: chosenDb?.booking_session_id || null,
      });
      setNewSessionTitle('');
      setNewSessionOpen(false);
      if (created) showToast(`Opened "${created.title}"`);
    } catch (err) {
      setError(err?.message || 'Could not create event session.');
    } finally {
      setCreatingSession(false);
    }
  };

  const handleConfirmDeleteSession = async () => {
    if (!deleteTarget || deletingSession) return;
    setDeletingSession(true);
    setError('');
    try {
      const res = await fetch('/api/cull-sessions-delete', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: deleteTarget.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const deletedTitle = deleteTarget.title || 'session';
      clearOfflineSession(deleteTarget.id, null, { removeSnapshot: true }).catch(() => {});
      setOfflineSavedIds((prev) => {
        const next = new Set(prev);
        next.delete(String(deleteTarget.id));
        return next;
      });
      setDeleteTarget(null);
      notifyDbRefresh('edit-delete');
      await loadSessionsList();
      showToast(`Deleted "${deletedTitle}" & freed R2 previews`);
    } catch (err) {
      setError(err?.message || 'Could not delete session.');
    } finally {
      setDeletingSession(false);
    }
  };

  const handleRunR2Cleanup = async () => {
    if (cleaningR2) return;
    setCleaningR2(true);
    setError('');
    try {
      const res = await fetch('/api/cull-cleanup', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeOrphans: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const expired = Number(data.clearedSessions || 0);
      const orphans = Number(data.deletedOrphanKeys || 0);
      const freed = Number(data.freedBytes || 0);
      if (expired > 0) await loadSessionsList();
      if (expired === 0 && orphans === 0) {
        showToast('R2 storage is clean · 0 expired, 0 orphans');
      } else {
        showToast(`Cleaned R2 · ${expired} expired, ${orphans} orphans (${formatBytes(freed)} freed)`);
      }
    } catch (err) {
      setError(err?.message || 'Could not run R2 cleanup.');
    } finally {
      setCleaningR2(false);
    }
  };

  const resetWorkspaceToHome = useCallback(() => {
    uploadAbortRef.current = true;
    for (const timer of saveTimersRef.current.values()) clearTimeout(timer);
    saveTimersRef.current.clear();
    revokeLocalObjectUrls(photosRef.current);
    setActiveSession(null);
    preloadedImageCacheRef.current.clear();
    setPhotos([]);
    setActiveId(null);
    setCompareRightId(null);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
    setLoadProgress(null);
    setSyncStatus('idle');
    setWorkspaceMode('home');
    writeSessionIdToUrl('');
    loadSessionsList();
  }, [loadSessionsList, revokeLocalObjectUrls]);

  useEffect(() => {
    const handlePopState = () => {
      if (workspaceModeRef.current !== 'home' && !window.history.state?.ssEditWorkspace) {
        resetWorkspaceToHome();
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [resetWorkspaceToHome]);

  const handleBackToSessions = () => {
    if (typeof window !== 'undefined' && window.history.state?.ssEditWorkspace) {
      window.history.back();
      return;
    }
    resetWorkspaceToHome();
  };

  const handleStartQuickLocal = () => {
    uploadAbortRef.current = true;
    revokeLocalObjectUrls(photosRef.current);
    setActiveSession(null);
    setPhotos([]);
    setActiveId(null);
    setCompareRightId(null);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
    setSyncStatus('idle');
    const shouldPush = workspaceModeRef.current === 'home';
    setWorkspaceMode('local');
    writeSessionIdToUrl('', { pushHistory: shouldPush });
  };

  const refreshPendingSyncCount = useCallback(async () => {
    const all = await getAllPendingPhotoEdits().catch(() => []);
    setPendingSyncCount(all.length);
    return all.length;
  }, []);

  const flushPendingOfflineOps = useCallback(async ({ silent = false } = {}) => {
    if (flushingOfflineRef.current) return 0;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
    const pending = await getAllPendingPhotoEdits().catch(() => []);
    setPendingSyncCount(pending.length);
    if (!pending.length) return 0;

    flushingOfflineRef.current = true;
    setSyncStatus((prev) => (prev === 'saving' ? prev : 'saving'));
    let synced = 0;
    let flagTouched = false;
    try {
      for (const op of pending) {
        const res = await fetch('/api/cull-photo-status', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: op.sessionId,
            photoId: op.photoId,
            ...op.payload,
          }),
        });
        if (res.status === 401) {
          setAuthRequired(true);
          break;
        }
        if (!res.ok) break;
        await removePendingPhotoEdit(op.key);
        synced += 1;
        if (op.payload?.status !== undefined) flagTouched = true;
      }
      const remaining = await refreshPendingSyncCount();
      setSyncStatus(remaining > 0 ? 'offline' : 'saved');
      if (flagTouched) notifyDbRefresh('edit-flag');
      if (synced > 0 && !silent) {
        showToast(`Synced ${synced} offline edit${synced === 1 ? '' : 's'} to Cloud`);
      }
      return synced;
    } catch {
      const remaining = await refreshPendingSyncCount();
      setSyncStatus(remaining > 0 ? 'offline' : 'error');
      return synced;
    } finally {
      flushingOfflineRef.current = false;
    }
  }, [refreshPendingSyncCount, showToast]);

  useEffect(() => {
    refreshPendingSyncCount();
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      flushPendingOfflineOps({ silent: true });
    }
    const handleOnline = () => {
      flushPendingOfflineOps({ silent: false });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [flushPendingOfflineOps, refreshPendingSyncCount]);

  const handleSaveEventOffline = useCallback(async () => {
    const session = activeSessionRef.current;
    const list = photosRef.current;
    if (!session?.id || !list.length || offlineCacheProgress) return;
    setError('');
    if (offlineSavedIds.has(String(session.id))) {
      const confirmed = window.confirm(
        `Remove cached offline WebP previews (${list.length} photos) for "${session.title || 'this event'}" from this device?`,
      );
      if (!confirmed) return;
      try {
        await clearOfflineSession(session.id, list);
        setOfflineSavedIds((prev) => {
          const next = new Set(prev);
          next.delete(String(session.id));
          return next;
        });
        showToast('Removed local offline WebP cache for this event');
      } catch (err) {
        setError(err?.message || 'Could not clear offline cache.');
      }
      return;
    }
    setOfflineCacheProgress({ done: 0, total: list.length * 2 });
    try {
      const res = await cacheSessionMediaOffline(list, ({ done, total }) => {
        setOfflineCacheProgress({ done, total });
      });
      await saveOfflineSessionSnapshot(session.id, session, undefined, {
        savedOffline: true,
        cachedCount: res.cached,
      });
      setOfflineSavedIds((prev) => new Set([...prev, String(session.id)]));
      showToast(`Saved ${list.length} photos for offline editing`);
    } catch (err) {
      setError(err?.message || 'Could not cache event offline.');
    } finally {
      setOfflineCacheProgress(null);
    }
  }, [offlineCacheProgress, offlineSavedIds, showToast]);

  // Cloud persistence helpers (with automatic IndexedDB offline queue fallback)
  const persistSinglePhotoCloud = useCallback(async (photoId, payload) => {
    const session = activeSessionRef.current;
    if (!session?.id || !photoId) return;
    const queueOffline = async () => {
      await enqueuePendingPhotoEdit(session.id, photoId, payload);
      await refreshPendingSyncCount();
      setSyncStatus('offline');
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await queueOffline();
      return;
    }
    setSyncStatus('saving');
    try {
      const res = await fetch('/api/cull-photo-status', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          photoId,
          ...payload,
        }),
      });
      if (!res.ok) {
        if (res.status >= 500) {
          await queueOffline();
          return;
        }
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const remaining = await refreshPendingSyncCount();
      setSyncStatus(remaining > 0 ? 'offline' : 'saved');
      if (payload.status !== undefined) notifyDbRefresh('edit-flag');
    } catch (err) {
      if (err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        await queueOffline();
        return;
      }
      setSyncStatus('error');
      setError(`Cloud save failed: ${err?.message || 'Network error'}`);
    }
  }, [refreshPendingSyncCount]);

  const persistBatchPhotosCloud = useCallback(async (photoIds, payload) => {
    const session = activeSessionRef.current;
    const ids = Array.from(photoIds || []).filter(Boolean);
    if (!session?.id || !ids.length) return;
    const queueBatchOffline = async () => {
      for (const id of ids) {
        await enqueuePendingPhotoEdit(session.id, id, payload);
      }
      await refreshPendingSyncCount();
      setSyncStatus('offline');
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await queueBatchOffline();
      return;
    }
    setSyncStatus('saving');
    try {
      const chunkSize = 100;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const slice = ids.slice(i, i + chunkSize);
        const res = await fetch('/api/cull-photo-batch', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: session.id,
            photoIds: slice,
            ...payload,
          }),
        });
        if (!res.ok) {
          if (res.status >= 500) {
            await queueBatchOffline();
            return;
          }
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      }
      const remaining = await refreshPendingSyncCount();
      setSyncStatus(remaining > 0 ? 'offline' : 'saved');
      if (payload.status !== undefined) notifyDbRefresh('edit-flag');
    } catch (err) {
      if (err instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        await queueBatchOffline();
        return;
      }
      setSyncStatus('error');
      setError(`Cloud batch save failed: ${err?.message || 'Network error'}`);
    }
  }, [refreshPendingSyncCount]);

  const scheduleCloudEditSave = useCallback((photoId, nextSettings) => {
    if (!activeSessionRef.current?.id || !photoId) return;
    const prevTimer = saveTimersRef.current.get(photoId);
    if (prevTimer) clearTimeout(prevTimer);
    setSyncStatus('saving');
    const timer = setTimeout(() => {
      saveTimersRef.current.delete(photoId);
      persistSinglePhotoCloud(photoId, { editSettings: nextSettings });
    }, EDIT_SAVE_DEBOUNCE_MS);
    saveTimersRef.current.set(photoId, timer);
  }, [persistSinglePhotoCloud]);

  const counts = useMemo(() => {
    let picked = 0;
    let rejected = 0;
    let edited = 0;
    for (const p of photos) {
      if (p.flag === 'picked') picked += 1;
      else if (p.flag === 'rejected') rejected += 1;
      if (hasActiveEdits(p.settings)) edited += 1;
    }
    return { total: photos.length, picked, rejected, edited };
  }, [photos]);

  const hasActiveFilter = filterMode !== 'all' || starFilterVal > 0;

  const resetAllFilters = useCallback(() => {
    setFilterMode('all');
    setStarFilterVal(0);
    setStarFilterOp('gte');
    setStarFilterOpen(false);
  }, []);

  const toggleStarFilterPopover = useCallback(() => {
    setStarFilterOpen((prev) => {
      if (prev) return false;
      const btn = starFilterBtnRef.current;
      if (btn) {
        const rect = btn.getBoundingClientRect();
        const popoverWidth = 240;
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - popoverWidth - 8));
        const top = rect.bottom + 6;
        setStarFilterPos({ top, left });
      }
      return true;
    });
  }, []);

  useEffect(() => {
    if (!starFilterOpen) return undefined;
    const handlePointerDown = (e) => {
      if (starFilterBtnRef.current?.contains(e.target)) return;
      if (starFilterPopoverRef.current?.contains(e.target)) return;
      setStarFilterOpen(false);
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setStarFilterOpen(false);
    };
    const handleViewportChange = () => setStarFilterOpen(false);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [starFilterOpen]);

  const visiblePhotos = useMemo(() => {
    let list = photos;
    if (filterMode === 'picked') list = list.filter((p) => p.flag === 'picked');
    else if (filterMode === 'rejected') list = list.filter((p) => p.flag === 'rejected');
    else if (filterMode === 'edited') list = list.filter((p) => hasActiveEdits(p.settings));

    if (starFilterVal > 0) {
      list = list.filter((p) => {
        const r = Number(p.rating || 0);
        if (starFilterOp === 'gte') return r >= starFilterVal;
        if (starFilterOp === 'eq') return r === starFilterVal;
        return r <= starFilterVal;
      });
    }
    return list;
  }, [photos, filterMode, starFilterOp, starFilterVal]);

  const activePhoto = useMemo(
    () => visiblePhotos.find((p) => p.id === activeId) || visiblePhotos[0] || photos[0] || null,
    [visiblePhotos, photos, activeId],
  );

  const compareRightPhoto = useMemo(() => {
    if (!visiblePhotos.length) return null;
    if (compareRightId && compareRightId !== activePhoto?.id) {
      const hit = visiblePhotos.find((p) => p.id === compareRightId);
      if (hit) return hit;
    }
    const idx = visiblePhotos.findIndex((p) => p.id === activePhoto?.id);
    if (idx >= 0 && visiblePhotos[idx + 1]) return visiblePhotos[idx + 1];
    if (idx > 0 && visiblePhotos[idx - 1]) return visiblePhotos[idx - 1];
    return visiblePhotos.find((p) => p.id !== activePhoto?.id) || activePhoto || null;
  }, [visiblePhotos, compareRightId, activePhoto]);

  useEffect(() => {
    if (visiblePhotos.length && !visiblePhotos.some((p) => p.id === activeId)) {
      setActiveId(visiblePhotos[0].id);
    }
  }, [visiblePhotos, activeId]);

  const panOffsetRef = useRef({ x: 0, y: 0 });
  const isCoarsePointer = useMemo(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false
  ), []);

  // Reset zoom & pan when switching photos or view mode
  useEffect(() => {
    panOffsetRef.current = { x: 0, y: 0 };
    if (canvasRef.current) canvasRef.current.style.transform = '';
    setZoomScale(1);
    setPanOffset({ x: 0, y: 0 });
    setShowOriginal(false);
  }, [activePhoto?.id, viewMode]);

  useEffect(() => {
    if ((viewMode !== 'single' && viewMode !== 'compare') || !activePhoto || !filmstripRef.current) return;
    const activeBtn = filmstripRef.current.querySelector(`[data-photo-id="${activePhoto.id}"]`);
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
    }
  }, [activePhoto?.id, viewMode]);

  useEffect(() => () => {
    uploadAbortRef.current = true;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    for (const timer of saveTimersRef.current.values()) clearTimeout(timer);
    saveTimersRef.current.clear();
    if (rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
    revokeLocalObjectUrls(photosRef.current);
  }, [revokeLocalObjectUrls]);

  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto?.proxyUrl || !canvasRef.current) return undefined;
    let cancelled = false;
    const cache = preloadedImageCacheRef.current;
    const url = activePhoto.proxyUrl;

    const canvas = canvasRef.current;
    const onContextLost = (ev) => {
      ev.preventDefault();
      if (rendererRef.current) {
        rendererRef.current = null;
      }
    };
    const onContextRestored = () => {
      if (!cancelled && activeImageRef.current && canvasRef.current) {
        try {
          rendererRef.current = new WebGLPhotoRenderer(canvasRef.current, { preserveDrawingBuffer: false });
          rendererRef.current.setImage(activeImageRef.current);
          rendererRef.current.render(showOriginalRef.current ? createDefaultEditSettings() : activePhoto.settings);
        } catch (err) {
          setError(err?.message || 'WebGL context restore failed.');
        }
      }
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    const renderDecoded = async (decodedImg) => {
      if (cancelled || !canvasRef.current) return;
      try {
        if (typeof decodedImg.decode === 'function') {
          await decodedImg.decode().catch(() => {});
        }
        if (cancelled || !canvasRef.current) return;
        if (!rendererRef.current) {
          rendererRef.current = new WebGLPhotoRenderer(canvasRef.current, { preserveDrawingBuffer: false });
        }
        activeImageRef.current = decodedImg;
        rendererRef.current.setImage(decodedImg);
        rendererRef.current.render(showOriginalRef.current ? createDefaultEditSettings() : activePhoto.settings);
      } catch (err) {
        setError(err?.message || 'WebGL initialization failed.');
      }
    };

    const cached = cache.get(url);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      renderDecoded(cached);
      return () => {
        cancelled = true;
        canvas.removeEventListener('webglcontextlost', onContextLost, false);
        canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      };
    }

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cache.size >= 160) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) cache.delete(oldestKey);
      }
      cache.set(url, img);
      renderDecoded(img);
    };
    img.onerror = () => {
      if (!cancelled) setError(`Could not load preview for ${activePhoto.name}.`);
    };
    img.src = url;

    return () => {
      cancelled = true;
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
    };
  }, [activePhoto?.id, activePhoto?.proxyUrl, viewMode]);

  // Silent background preload (+6 ahead, -2 behind) + persistent in-memory cache so left/right swiping is instant
  useEffect(() => {
    if (workspaceMode === 'home' || !activePhoto?.id || !visiblePhotos.length) return;
    const idx = visiblePhotos.findIndex((p) => p.id === activePhoto.id);
    if (idx < 0) return;

    const cache = preloadedImageCacheRef.current;
    const offsets = [1, 2, 3, -1, 4, 5, 6, -2];
    for (const offset of offsets) {
      const target = visiblePhotos[idx + offset];
      const url = target?.proxyUrl;
      if (!url || cache.has(url)) continue;
      if (cache.size >= 160) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) cache.delete(oldestKey);
      }
      const preImg = new Image();
      preImg.decoding = 'async';
      preImg.src = url;
      if (Math.abs(offset) <= 3 && typeof preImg.decode === 'function') {
        preImg.decode().catch(() => {});
      }
      cache.set(url, preImg);
    }
  }, [activePhoto?.id, visiblePhotos, workspaceMode]);

  const liveSettingsRef = useRef(null);
  const previewRafRef = useRef(0);
  const showOriginalRef = useRef(false);
  showOriginalRef.current = showOriginal;

  const requestPreview = useCallback((nextSettings) => {
    liveSettingsRef.current = nextSettings;
    if (previewRafRef.current) return;
    previewRafRef.current = requestAnimationFrame(() => {
      previewRafRef.current = 0;
      if (!rendererRef.current) return;
      const target = liveSettingsRef.current;
      if (!target) return;
      rendererRef.current.render(showOriginalRef.current ? createDefaultEditSettings() : target);
    });
  }, []);

  useEffect(() => () => {
    if (previewRafRef.current) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = 0;
    }
  }, []);

  useEffect(() => {
    liveSettingsRef.current = null;
    if (viewMode !== 'single' || !activePhoto || !rendererRef.current) return;
    rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
  }, [activePhoto?.id, activePhoto?.settings, showOriginal, viewMode]);

  // Destroy WebGL renderer whenever single canvas is unmounted
  useEffect(() => {
    if ((viewMode !== 'single' || workspaceMode === 'home') && rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
  }, [viewMode, workspaceMode]);

  const cycleZoom = useCallback((explicitScale = null) => {
    setZoomScale((prev) => {
      const next = explicitScale !== null
        ? explicitScale
        : (prev === 1 ? 2 : prev === 2 ? 3 : 1);
      if (next === 1) {
        panOffsetRef.current = { x: 0, y: 0 };
        if (canvasRef.current) canvasRef.current.style.transform = '';
        setPanOffset({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const handleStagePointerDown = (e) => {
    if (skinPickerActive) {
      e.preventDefault();
      e.stopPropagation();
      const canvas = canvasRef.current;
      const img = activeImageRef.current;
      if (canvas && img && activePhoto) {
        const rect = canvas.getBoundingClientRect();
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const normX = (e.clientX - rect.left) / rect.width;
          const normY = (e.clientY - rect.top) / rect.height;
          const stats = sampleSkinStatsAt(img, normX, normY);
          if (stats) {
            setSkinRef({ photoId: activePhoto.id, photoName: activePhoto.name, stats });
            showToast(`Skin Ref sampled from ${activePhoto.name}`);
          }
        }
      }
      setSkinPickerActive(false);
      return;
    }
    if (wbPickerActive) {
      e.preventDefault();
      e.stopPropagation();
      const canvas = canvasRef.current;
      const img = activeImageRef.current;
      if (canvas && img) {
        const rect = canvas.getBoundingClientRect();
        if (
          rect.width > 0 &&
          rect.height > 0 &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          const normX = (e.clientX - rect.left) / rect.width;
          const normY = (e.clientY - rect.top) / rect.height;
          const wb = sampleImageWhiteBalanceAt(img, normX, normY);
          if (wb) {
            updateSettingsBatch({ temp: wb.temp, tint: wb.tint });
            showToast(`Picked WB: Temp ${wb.temp >= 0 ? `+${wb.temp}` : wb.temp} · Tint ${wb.tint >= 0 ? `+${wb.tint}` : wb.tint}`);
          }
        }
      }
      setWbPickerActive(false);
      return;
    }
    if (zoomScale > 1) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: panOffsetRef.current.x,
        originY: panOffsetRef.current.y,
      };
    } else {
      if (stageSwipeRef.current?.holdTimer) clearTimeout(stageSwipeRef.current.holdTimer);
      const isTouch = e.pointerType === 'touch';
      const holdTimer = setTimeout(() => {
        if (stageSwipeRef.current && !stageSwipeRef.current.moved) {
          setShowOriginal(true);
        }
      }, isTouch ? 220 : 180);
      stageSwipeRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        holdTimer,
      };
    }
  };

  const handleStagePointerMove = (e) => {
    const drag = panDragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const nextX = drag.originX + (e.clientX - drag.startX);
      const nextY = drag.originY + (e.clientY - drag.startY);
      panOffsetRef.current = { x: nextX, y: nextY };
      if (canvasRef.current) {
        canvasRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) scale(${zoomScale})`;
      }
      return;
    }
    const swipe = stageSwipeRef.current;
    if (swipe && swipe.pointerId === e.pointerId && !swipe.moved) {
      if (Math.hypot(e.clientX - swipe.startX, e.clientY - swipe.startY) > 12) {
        swipe.moved = true;
        if (swipe.holdTimer) {
          clearTimeout(swipe.holdTimer);
          swipe.holdTimer = null;
        }
        setShowOriginal(false);
      }
    }
  };

  const handleStagePointerUp = (e) => {
    if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
      panDragRef.current = null;
      setPanOffset({ ...panOffsetRef.current });
    }
    const swipe = stageSwipeRef.current;
    if (swipe && swipe.pointerId === e.pointerId) {
      if (swipe.holdTimer) clearTimeout(swipe.holdTimer);
      const dx = e.clientX - swipe.startX;
      const dy = e.clientY - swipe.startY;
      stageSwipeRef.current = null;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        stepPhoto(dx < 0 ? 1 : -1);
      }
    }
    setShowOriginal(false);
  };

  const handleFilesSelected = async (e) => {
    const rawFiles = Array.from(e.target.files || []).filter((f) => {
      const name = (f.name || '').toLowerCase();
      return !name.startsWith('.') && (f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(name));
    });
    e.target.value = '';
    if (!rawFiles.length) return;

    rawFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    setError('');
    uploadAbortRef.current = false;

    if (workspaceMode === 'cloud' && activeSession?.id) {
      const sessionId = activeSession.id;
      const existingNames = new Set(
        photosRef.current
          .filter((p) => p.hasPreview)
          .map((p) => normalizeFileKey(p.name)),
      );

      const toUpload = [];
      let skippedCount = 0;
      for (const file of rawFiles) {
        registerLocalFile(file);
        if (existingNames.has(normalizeFileKey(file.name))) {
          skippedCount += 1;
        } else {
          toUpload.push(file);
        }
      }
      setRelinkVersion((v) => v + 1);

      if (!toUpload.length) {
        showToast(`All ${skippedCount} photos already in Cloud (originals relinked)`);
        return;
      }

      const baseOrder = photosRef.current.length;
      setLoadProgress({
        done: 0,
        total: toUpload.length,
        skipped: skippedCount,
        label: 'Uploading WebP',
      });

      let cursor = 0;
      let done = 0;
      let uploadedCount = 0;

      const uploadOne = async (file, order) => {
        const processed = await processCullUploadFile(file);
        const cleanName = cleanCullFilename(file.name);
        const form = new FormData();
        form.append('sessionId', sessionId);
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
        return data.photo ? mapCloudPhotoToState(data.photo) : null;
      };

      const worker = async () => {
        while (cursor < toUpload.length && !uploadAbortRef.current) {
          const idx = cursor;
          cursor += 1;
          const file = toUpload[idx];
          try {
            const item = await uploadOne(file, baseOrder + idx);
            if (item) {
              item.file = file;
              if (uploadedCount === 0 && photosRef.current.length === 0) {
                setRenamePrefix(guessRenamePrefix(file.name));
              }
              uploadedCount += 1;
              setPhotos((prev) => {
                const exists = prev.some((p) => p.id === item.id);
                if (exists) return prev.map((p) => (p.id === item.id ? { ...p, ...item } : p));
                return [...prev, item];
              });
              setActiveId((prev) => prev || item.id);
            }
          } catch (err) {
            if (!uploadAbortRef.current) {
              setError(`Upload failed for ${file.name}: ${err?.message || 'Error'}`);
            }
          } finally {
            done += 1;
            setLoadProgress({
              done,
              total: toUpload.length,
              skipped: skippedCount,
              label: 'Uploading WebP',
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(UPLOAD_CONCURRENCY, toUpload.length) }, () => worker()),
      );
      const wasAborted = uploadAbortRef.current;
      setLoadProgress(null);
      setRelinkVersion((v) => v + 1);
      if (uploadedCount > 0) {
        setSyncStatus('saved');
        notifyDbRefresh('edit-upload');
        const skipNote = skippedCount > 0 ? ` (${skippedCount} existing skipped)` : '';
        showToast(
          wasAborted
            ? `Paused · Uploaded ${uploadedCount} of ${toUpload.length} photos${skipNote}`
            : `Uploaded ${uploadedCount} WebP ${uploadedCount === 1 ? 'preview' : 'previews'}${skipNote}`,
        );
      } else if (wasAborted) {
        showToast('Upload stopped');
      }
      return;
    }

    setLoadProgress({ done: 0, total: rawFiles.length, skipped: 0, label: 'Loading local' });
    let loadedCount = 0;

    for (let i = 0; i < rawFiles.length; i += 1) {
      if (uploadAbortRef.current) break;
      const file = rawFiles[i];
      try {
        registerLocalFile(file);
        const proxy = await createPreviewProxy(file, 1600);
        const item = {
          id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          name: file.name,
          size: file.size,
          width: proxy.width,
          height: proxy.height,
          proxyUrl: proxy.proxyUrl,
          thumbUrl: proxy.thumbUrl,
          proxyBytes: proxy.proxyBytes,
          hasPreview: true,
          flag: 'unflagged',
          rating: 0,
          settings: createDefaultEditSettings(),
          isCloud: false,
        };
        if (loadedCount === 0 && photosRef.current.length === 0) {
          setRenamePrefix(guessRenamePrefix(file.name));
        }
        setPhotos((prev) => [...prev, item]);
        setActiveId((prev) => prev || item.id);
        loadedCount += 1;
      } catch (err) {
        setError(`Could not decode ${file.name}: ${err?.message || 'Unsupported image'}`);
      }
      setLoadProgress({ done: i + 1, total: rawFiles.length, skipped: 0, label: 'Loading local' });
    }

    setLoadProgress(null);
    setRelinkVersion((v) => v + 1);
    if (loadedCount > 0) {
      showToast(`Loaded ${loadedCount} ${loadedCount === 1 ? 'photo' : 'photos'} (Local WebP preview ready)`);
    }
  };

  const handleRelinkOriginals = (e) => {
    const rawFiles = Array.from(e.target.files || []).filter((f) => {
      const name = (f.name || '').toLowerCase();
      return !name.startsWith('.') && (f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(name));
    });
    e.target.value = '';
    if (!rawFiles.length) return;

    for (const file of rawFiles) {
      registerLocalFile(file);
    }
    setRelinkVersion((v) => v + 1);

    let linkedCount = 0;
    for (const p of photosRef.current) {
      if (findLinkedLocalFile(p)) linkedCount += 1;
    }
    showToast(`Linked ${linkedCount} of ${photosRef.current.length} local originals`);
  };

  const getTargetIds = useCallback(() => {
    if (selectedIds.size > 0) return new Set(selectedIds);
    if (activePhoto?.id) return new Set([activePhoto.id]);
    return new Set();
  }, [selectedIds, activePhoto?.id]);

  const pushUndoEntry = useCallback((entry) => {
    if (!entry?.changes?.length) return;
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STACK - 1)), entry]);
    setRedoStack([]);
  }, []);

  const previewSetting = useCallback((key, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    const base = liveSettingsRef.current
      || photosRef.current.find((p) => p.id === targetId)?.settings
      || activePhoto.settings;
    if (!base) return;
    requestPreview({ ...base, [key]: value });
  }, [activePhoto, requestPreview]);

  const updateSetting = useCallback((key, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    liveSettingsRef.current = null;
    const current = photosRef.current.find((p) => p.id === targetId) || activePhoto;
    if (current.settings?.[key] === value) return;
    const prevClone = cloneEditSettings(current.settings);
    const nextSettings = { ...current.settings, [key]: value };
    pushUndoEntry({
      type: 'settings',
      label: key,
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(nextSettings) }],
    });
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: nextSettings } : p
    )));
    scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, pushUndoEntry, scheduleCloudEditSave]);

  const updateSettingsBatch = useCallback((patch, label = 'adjustment') => {
    const targetId = activePhoto?.id;
    if (!targetId || !patch) return;
    liveSettingsRef.current = null;
    const current = photosRef.current.find((p) => p.id === targetId) || activePhoto;
    const prevClone = cloneEditSettings(current.settings);
    const nextSettings = { ...current.settings, ...patch };
    pushUndoEntry({
      type: 'settings',
      label,
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(nextSettings) }],
    });
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: nextSettings } : p
    )));
    scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, pushUndoEntry, scheduleCloudEditSave]);

  const handleAutoWb = useCallback(() => {
    const img = activeImageRef.current;
    if (!img || !activePhoto) return;
    const wb = computeAutoWhiteBalanceFromImage(img);
    updateSettingsBatch({ temp: wb.temp, tint: wb.tint });
    setWbPickerActive(false);
    showToast(`Auto WB: Temp ${wb.temp >= 0 ? `+${wb.temp}` : wb.temp} · Tint ${wb.tint >= 0 ? `+${wb.tint}` : wb.tint}`);
  }, [activePhoto, updateSettingsBatch, showToast]);

  const handleAutoStraighten = useCallback(() => {
    const img = activeImageRef.current;
    if (!img || !activePhoto) return;
    const res = computeAutoStraightenFromImage(img);
    if (!res.detected) {
      showToast('No strong horizon or vertical lines detected — adjust manually');
      return;
    }
    updateSetting('straighten', res.angle);
    if (Math.abs(res.angle) < 0.05) {
      showToast('Already level (0.0°)');
    } else {
      showToast(`Auto Straighten: ${res.angle > 0 ? '+' : ''}${res.angle.toFixed(1)}°`);
    }
  }, [activePhoto, updateSetting, showToast]);

  const handleSetSkinRefAuto = useCallback(() => {
    const img = activeImageRef.current;
    if (!img || !activePhoto) return;
    const stats = extractSkinStatsFromImage(img);
    if (!stats) {
      setSkinPickerActive(true);
      showToast('No skin area auto-detected — tap directly on a face to set Skin Ref');
      return;
    }
    setSkinPickerActive(false);
    setSkinRef({ photoId: activePhoto.id, photoName: activePhoto.name, stats });
    showToast(`Skin Ref set from ${activePhoto.name}`);
  }, [activePhoto, showToast]);

  const handleApplySkinMatch = useCallback((mode) => {
    const img = activeImageRef.current;
    if (!img || !activePhoto || !skinRef?.stats) return;
    const targetStats = extractSkinStatsFromImage(img);
    if (!targetStats) {
      showToast('No skin tone detected in this photo — try Tap Skin on the reference');
      return;
    }
    const matched = computeSkinMatchSettings(skinRef.stats, targetStats, activePhoto.settings, mode);
    const targetId = activePhoto.id;
    const prevClone = cloneEditSettings(activePhoto.settings);
    pushUndoEntry({
      type: 'settings',
      label: 'Skin Match',
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(matched) }],
    });
    setPhotos((prev) => prev.map((p) => (p.id === targetId ? { ...p, settings: matched } : p)));
    scheduleCloudEditSave(targetId, matched);
    showToast(mode === 'hybrid' ? 'Matched Skin + Ambient (Hybrid)' : 'Matched Skin Only (Orange/Red HSL)');
  }, [activePhoto, skinRef, pushUndoEntry, scheduleCloudEditSave, showToast]);

  const previewHslSetting = useCallback((channelKey, prop, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    const base = liveSettingsRef.current
      || photosRef.current.find((p) => p.id === targetId)?.settings
      || activePhoto.settings;
    if (!base) return;
    requestPreview({
      ...base,
      hsl: {
        ...base.hsl,
        [channelKey]: {
          ...base.hsl[channelKey],
          [prop]: value,
        },
      },
    });
  }, [activePhoto, requestPreview]);

  const updateHslSetting = useCallback((channelKey, prop, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    liveSettingsRef.current = null;
    const current = photosRef.current.find((p) => p.id === targetId) || activePhoto;
    if (current.settings?.hsl?.[channelKey]?.[prop] === value) return;
    const prevClone = cloneEditSettings(current.settings);
    const nextSettings = {
      ...current.settings,
      hsl: {
        ...current.settings.hsl,
        [channelKey]: {
          ...current.settings.hsl[channelKey],
          [prop]: value,
        },
      },
    };
    pushUndoEntry({
      type: 'settings',
      label: `${channelKey} HSL`,
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(nextSettings) }],
    });
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: nextSettings } : p
    )));
    scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, pushUndoEntry, scheduleCloudEditSave]);

  const previewColorGradingZone = useCallback((zoneKey, patch) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    const base = liveSettingsRef.current
      || photosRef.current.find((p) => p.id === targetId)?.settings
      || activePhoto.settings;
    if (!base) return;
    const cg = normalizeColorGrading(base.colorGrading);
    requestPreview({
      ...base,
      colorGrading: {
        ...cg,
        [zoneKey]: { ...cg[zoneKey], ...patch },
      },
    });
  }, [activePhoto, requestPreview]);

  const updateColorGradingZone = useCallback((zoneKey, patch) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    liveSettingsRef.current = null;
    const current = photosRef.current.find((p) => p.id === targetId) || activePhoto;
    const cg = normalizeColorGrading(current.settings?.colorGrading);
    const nextZone = { ...cg[zoneKey], ...patch };
    if (
      cg[zoneKey].h === nextZone.h
      && cg[zoneKey].s === nextZone.s
      && cg[zoneKey].l === nextZone.l
    ) return;
    const prevClone = cloneEditSettings(current.settings);
    const nextSettings = {
      ...current.settings,
      colorGrading: {
        ...cg,
        [zoneKey]: nextZone,
      },
    };
    pushUndoEntry({
      type: 'settings',
      label: `${zoneKey} grading`,
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(nextSettings) }],
    });
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: nextSettings } : p
    )));
    scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, pushUndoEntry, scheduleCloudEditSave]);

  const previewColorGradingGlobal = useCallback((prop, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    const base = liveSettingsRef.current
      || photosRef.current.find((p) => p.id === targetId)?.settings
      || activePhoto.settings;
    if (!base) return;
    const cg = normalizeColorGrading(base.colorGrading);
    requestPreview({
      ...base,
      colorGrading: { ...cg, [prop]: value },
    });
  }, [activePhoto, requestPreview]);

  const updateColorGradingGlobal = useCallback((prop, value) => {
    const targetId = activePhoto?.id;
    if (!targetId) return;
    liveSettingsRef.current = null;
    const current = photosRef.current.find((p) => p.id === targetId) || activePhoto;
    const cg = normalizeColorGrading(current.settings?.colorGrading);
    if (cg[prop] === value) return;
    const prevClone = cloneEditSettings(current.settings);
    const nextSettings = {
      ...current.settings,
      colorGrading: { ...cg, [prop]: value },
    };
    pushUndoEntry({
      type: 'settings',
      label: `Color Grading ${prop}`,
      changes: [{ id: targetId, prev: prevClone, next: cloneEditSettings(nextSettings) }],
    });
    setPhotos((prev) => prev.map((p) => (
      p.id === targetId ? { ...p, settings: nextSettings } : p
    )));
    scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, pushUndoEntry, scheduleCloudEditSave]);

  const applyFlag = useCallback((flag, explicitIds = null) => {
    const targets = explicitIds ? new Set(explicitIds) : getTargetIds();
    if (!targets.size) return;

    flashActionHud('flag', flag);

    const changes = [];
    for (const p of photosRef.current) {
      if (targets.has(p.id) && p.flag !== flag) {
        changes.push({ id: p.id, prevFlag: p.flag, nextFlag: flag });
      }
    }
    if (!changes.length) return;

    pushUndoEntry({ type: 'flag', changes });
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, flag } : p)));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { status: flag });
    } else {
      persistBatchPhotosCloud(targets, { status: flag });
    }
    if (targets.size > 1) {
      const label = flag === 'picked' ? 'Picked' : flag === 'rejected' ? 'Rejected' : 'Unflagged';
      showToast(`${label} ${targets.size} photos`);
    }
  }, [getTargetIds, flashActionHud, pushUndoEntry, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const applyRating = useCallback((rating, explicitIds = null) => {
    const targets = explicitIds ? new Set(explicitIds) : getTargetIds();
    if (!targets.size) return;

    flashActionHud('rating', rating);

    const changes = [];
    for (const p of photosRef.current) {
      if (targets.has(p.id) && p.rating !== rating) {
        changes.push({ id: p.id, prevRating: p.rating, nextRating: rating });
      }
    }
    if (!changes.length) return;

    pushUndoEntry({ type: 'rating', changes });
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, rating } : p)));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { rating });
    } else {
      persistBatchPhotosCloud(targets, { rating });
    }
    if (targets.size > 1) {
      showToast(rating > 0 ? `Rated ${rating}★ (${targets.size} photos)` : `Cleared rating (${targets.size} photos)`);
    }
  }, [getTargetIds, flashActionHud, pushUndoEntry, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const applyHistoryEntry = useCallback((entry, direction) => {
    if (!entry?.changes?.length) return;
    const isUndo = direction === 'undo';
    const byId = new Map(entry.changes.map((c) => [c.id, c]));

    if (entry.type === 'flag') {
      setPhotos((prev) => prev.map((p) => {
        const c = byId.get(p.id);
        if (!c) return p;
        return { ...p, flag: isUndo ? c.prevFlag : c.nextFlag };
      }));
      // Group by target flag for clean cloud sync
      const byFlag = new Map();
      for (const c of entry.changes) {
        const val = isUndo ? c.prevFlag : c.nextFlag;
        if (!byFlag.has(val)) byFlag.set(val, []);
        byFlag.get(val).push(c.id);
      }
      for (const [val, ids] of byFlag.entries()) {
        if (ids.length === 1) persistSinglePhotoCloud(ids[0], { status: val });
        else persistBatchPhotosCloud(ids, { status: val });
      }
      showToast(isUndo ? 'Undid flag change' : 'Redid flag change');
    } else if (entry.type === 'rating') {
      setPhotos((prev) => prev.map((p) => {
        const c = byId.get(p.id);
        if (!c) return p;
        return { ...p, rating: isUndo ? c.prevRating : c.nextRating };
      }));
      const byRating = new Map();
      for (const c of entry.changes) {
        const val = isUndo ? c.prevRating : c.nextRating;
        if (!byRating.has(val)) byRating.set(val, []);
        byRating.get(val).push(c.id);
      }
      for (const [val, ids] of byRating.entries()) {
        if (ids.length === 1) persistSinglePhotoCloud(ids[0], { rating: val });
        else persistBatchPhotosCloud(ids, { rating: val });
      }
      showToast(isUndo ? 'Undid star rating' : 'Redid star rating');
    } else if (entry.type === 'settings') {
      liveSettingsRef.current = null;
      setPhotos((prev) => prev.map((p) => {
        const c = byId.get(p.id);
        if (!c) return p;
        return { ...p, settings: cloneEditSettings(isUndo ? c.prev : c.next) };
      }));
      if (entry.changes.length === 1) {
        const c = entry.changes[0];
        persistSinglePhotoCloud(c.id, { editSettings: isUndo ? c.prev : c.next });
      } else {
        const CONCURRENCY = 6;
        (async () => {
          for (let i = 0; i < entry.changes.length; i += CONCURRENCY) {
            await Promise.allSettled(
              entry.changes.slice(i, i + CONCURRENCY).map((c) => (
                persistSinglePhotoCloud(c.id, { editSettings: isUndo ? c.prev : c.next })
              )),
            );
          }
        })();
      }
      const lbl = entry.label ? ` ${entry.label}` : ' edit';
      showToast(isUndo ? `Undid${lbl}` : `Redid${lbl}`);
    }
  }, [persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_UNDO_STACK - 1)), entry]);
    applyHistoryEntry(entry, 'undo');
  }, [undoStack, applyHistoryEntry]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STACK - 1)), entry]);
    applyHistoryEntry(entry, 'redo');
  }, [redoStack, applyHistoryEntry]);

  const handleResetPhoto = useCallback(() => {
    const targets = getTargetIds();
    if (!targets.size) return;
    const resetSettings = createDefaultEditSettings();
    const changes = [];
    for (const p of photosRef.current) {
      if (targets.has(p.id)) {
        changes.push({ id: p.id, prev: cloneEditSettings(p.settings), next: cloneEditSettings(resetSettings) });
      }
    }
    if (changes.length) pushUndoEntry({ type: 'settings', label: 'Reset', changes });
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: createDefaultEditSettings() } : p
    )));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { editSettings: resetSettings });
    } else {
      persistBatchPhotosCloud(targets, { editSettings: resetSettings });
    }
    showToast(targets.size > 1 ? `Reset ${targets.size} photos` : 'Reset photo adjustments');
  }, [getTargetIds, pushUndoEntry, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handleCopySettings = useCallback(() => {
    if (!activePhoto) return;
    const seq = ++copySeqRef.current;
    setCopiedSettings(cloneEditSettings(activePhoto.settings));
    const currentImg = viewMode === 'single' ? activeImageRef.current : null;
    if (currentImg && currentImg.complete && currentImg.naturalWidth > 0) {
      setCopiedSkinLuma(extractCenterSkinLuminanceFromImage(currentImg));
    } else {
      setCopiedSkinLuma(null);
      const srcUrl = activePhoto.thumbUrl || activePhoto.proxyUrl;
      if (srcUrl) {
        loadImageForSkinAnalysis(srcUrl).then((img) => {
          if (copySeqRef.current !== seq) return;
          setCopiedSkinLuma(img ? extractCenterSkinLuminanceFromImage(img) : null);
        });
      }
    }
    showToast(`Copied settings from ${stripFileExtension(activePhoto.name)}`);
  }, [activePhoto, viewMode, showToast]);

  const handlePasteSettings = useCallback(() => {
    if (!copiedSettings) return;
    const targets = getTargetIds();
    if (!targets.size) return;
    const changes = [];
    for (const p of photosRef.current) {
      if (targets.has(p.id)) {
        changes.push({ id: p.id, prev: cloneEditSettings(p.settings), next: cloneEditSettings(copiedSettings) });
      }
    }
    if (changes.length) pushUndoEntry({ type: 'settings', label: 'Paste', changes });
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: cloneEditSettings(copiedSettings) } : p
    )));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { editSettings: copiedSettings });
    } else {
      persistBatchPhotosCloud(targets, { editSettings: copiedSettings });
    }
    showToast(targets.size > 1 ? `Pasted settings to ${targets.size} selected photos` : 'Pasted settings');
  }, [copiedSettings, getTargetIds, pushUndoEntry, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handleSmartPasteSettings = useCallback(async () => {
    if (!copiedSettings || smartPasting) return;
    const targets = getTargetIds();
    if (!targets.size) return;

    if (!copiedSkinLuma) {
      const changes = [];
      for (const p of photosRef.current) {
        if (targets.has(p.id)) {
          changes.push({ id: p.id, prev: cloneEditSettings(p.settings), next: cloneEditSettings(copiedSettings) });
        }
      }
      if (changes.length) pushUndoEntry({ type: 'settings', label: 'Smart Paste', changes });
      setPhotos((prev) => prev.map((p) => (
        targets.has(p.id) ? { ...p, settings: cloneEditSettings(copiedSettings) } : p
      )));
      if (targets.size === 1) {
        persistSinglePhotoCloud(Array.from(targets)[0], { editSettings: copiedSettings });
      } else {
        persistBatchPhotosCloud(targets, { editSettings: copiedSettings });
      }
      showToast('Smart Paste: no skin in source — applied exact settings');
      return;
    }

    const targetPhotos = photos.filter((p) => targets.has(p.id));
    if (!targetPhotos.length) return;

    setSmartPasting(true);
    try {
      const resultsById = new Map();
      const CONCURRENCY = 6;
      for (let i = 0; i < targetPhotos.length; i += CONCURRENCY) {
        const chunk = targetPhotos.slice(i, i + CONCURRENCY);
        const chunkResults = await Promise.all(chunk.map(async (photo) => {
          let img = null;
          if (
            targetPhotos.length === 1
            && viewMode === 'single'
            && activePhoto?.id === photo.id
            && activeImageRef.current?.complete
            && activeImageRef.current?.naturalWidth > 0
          ) {
            img = activeImageRef.current;
          } else {
            img = await loadImageForSkinAnalysis(photo.thumbUrl || photo.proxyUrl);
          }
          const targetSkin = img ? extractCenterSkinLuminanceFromImage(img) : null;
          const computed = computeSmartPasteSettings(copiedSettings, copiedSkinLuma, targetSkin);
          return [photo.id, computed];
        }));
        for (const [id, computed] of chunkResults) {
          resultsById.set(id, computed);
        }
      }

      const changes = [];
      for (const p of photosRef.current) {
        const res = resultsById.get(p.id);
        if (res) {
          changes.push({ id: p.id, prev: cloneEditSettings(p.settings), next: cloneEditSettings(res.settings) });
        }
      }
      if (changes.length) pushUndoEntry({ type: 'settings', label: 'Smart Paste', changes });
      setPhotos((prev) => prev.map((p) => {
        const res = resultsById.get(p.id);
        return res ? { ...p, settings: res.settings } : p;
      }));

      const entries = Array.from(resultsById.entries());
      for (let i = 0; i < entries.length; i += CONCURRENCY) {
        await Promise.allSettled(
          entries.slice(i, i + CONCURRENCY).map(([id, res]) => (
            persistSinglePhotoCloud(id, { editSettings: res.settings })
          )),
        );
      }

      if (entries.length === 1) {
        const [, single] = entries[0];
        if (single.adjusted) {
          const sign = single.deltaEv >= 0 ? '+' : '';
          showToast(`Smart Pasted (${sign}${single.deltaEv.toFixed(2)} EV skin match)`);
        } else {
          showToast('Smart Pasted (exact look applied)');
        }
      } else {
        const adjustedCount = entries.filter(([, r]) => r.adjusted).length;
        showToast(`Smart Pasted ${entries.length} photos (${adjustedCount} skin EV matched)`);
      }
    } finally {
      setSmartPasting(false);
    }
  }, [
    copiedSettings,
    copiedSkinLuma,
    smartPasting,
    getTargetIds,
    photos,
    viewMode,
    activePhoto?.id,
    persistSinglePhotoCloud,
    persistBatchPhotosCloud,
    showToast,
  ]);

  const handlePasteAll = useCallback(() => {
    if (!copiedSettings || !photos.length) return;
    if (photos.length > 20 && !pasteAllConfirm) {
      setPasteAllConfirm(true);
      if (pasteAllConfirmTimerRef.current) clearTimeout(pasteAllConfirmTimerRef.current);
      pasteAllConfirmTimerRef.current = setTimeout(() => setPasteAllConfirm(false), 4000);
      showToast(`Tap Paste All again to apply to all ${photos.length} photos`);
      return;
    }
    setPasteAllConfirm(false);
    if (pasteAllConfirmTimerRef.current) {
      clearTimeout(pasteAllConfirmTimerRef.current);
      pasteAllConfirmTimerRef.current = null;
    }
    const changes = photosRef.current.map((p) => ({
      id: p.id,
      prev: cloneEditSettings(p.settings),
      next: cloneEditSettings(copiedSettings),
    }));
    if (changes.length) pushUndoEntry({ type: 'settings', label: 'Paste All', changes });
    const allIds = photos.map((p) => p.id);
    setPhotos((prev) => prev.map((p) => ({ ...p, settings: cloneEditSettings(copiedSettings) })));
    persistBatchPhotosCloud(allIds, { editSettings: copiedSettings });
    showToast(`Applied settings to all ${photos.length} photos (Ctrl+Z to undo)`);
  }, [copiedSettings, photos, pasteAllConfirm, pushUndoEntry, persistBatchPhotosCloud, showToast]);

  const stepPhoto = useCallback((delta) => {
    if (!visiblePhotos.length) return;
    const idx = visiblePhotos.findIndex((p) => p.id === activePhoto?.id);
    const nextIdx = idx < 0
      ? 0
      : Math.min(visiblePhotos.length - 1, Math.max(0, idx + delta));
    if (visiblePhotos[nextIdx]) {
      setActiveId(visiblePhotos[nextIdx].id);
    }
  }, [visiblePhotos, activePhoto?.id]);

  const stepCompareRight = useCallback((delta) => {
    if (visiblePhotos.length < 2) return;
    const idx = visiblePhotos.findIndex((p) => p.id === compareRightPhoto?.id);
    let nextIdx = idx < 0 ? 0 : (idx + delta + visiblePhotos.length) % visiblePhotos.length;
    if (visiblePhotos[nextIdx]?.id === activePhoto?.id) {
      nextIdx = (nextIdx + (delta >= 0 ? 1 : -1) + visiblePhotos.length) % visiblePhotos.length;
    }
    if (visiblePhotos[nextIdx]) setCompareRightId(visiblePhotos[nextIdx].id);
  }, [visiblePhotos, compareRightPhoto?.id, activePhoto?.id]);

  const handleSwapCompare = useCallback(() => {
    if (!activePhoto || !compareRightPhoto || activePhoto.id === compareRightPhoto.id) return;
    const prevLeft = activePhoto.id;
    const prevRight = compareRightPhoto.id;
    setActiveId(prevRight);
    setCompareRightId(prevLeft);
  }, [activePhoto, compareRightPhoto]);

  const keyDownHandlerRef = useRef(null);
  keyDownHandlerRef.current = (e) => {
      if (workspaceMode === 'home') return;
      if (exportOpen || newSessionOpen || deleteTarget) {
        if (e.key === 'Escape') {
          setExportOpen(false);
          setNewSessionOpen(false);
          setDeleteTarget(null);
        }
        return;
      }
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }
      if (e.target?.getAttribute?.('role') === 'slider') return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        if (e.shiftKey) handleSmartPasteSettings();
        else handlePasteSettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(visiblePhotos.map((p) => p.id)));
        showToast(`Selected all ${visiblePhotos.length} visible photos`);
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        if (viewMode === 'grid') {
          setViewMode('single');
          setPhotoFullscreen(true);
        } else {
          setPhotoFullscreen((v) => !v);
        }
      } else if (e.key === '\\' || e.code === 'Backslash') {
        e.preventDefault();
        if (!holdOriginalRef.current) {
          holdOriginalRef.current = true;
          setShowOriginal(true);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (viewMode === 'compare' && compareTargetSlot === 'right') stepCompareRight(1);
        else stepPhoto(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (viewMode === 'compare' && compareTargetSlot === 'right') stepCompareRight(-1);
        else stepPhoto(-1);
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'grid' ? 'single' : 'grid'));
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        if (visiblePhotos.length >= 2) {
          setViewMode((m) => (m === 'compare' ? 'single' : 'compare'));
        }
      } else if (e.key.toLowerCase() === 'w') {
        e.preventDefault();
        if (viewMode === 'single') {
          setActiveTab('color');
          setWbPickerActive((v) => !v);
        }
      } else if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (viewMode === 'single') cycleZoom(zoomScale === 1 ? 2 : 1);
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        applyFlag('picked');
      } else if (e.key.toLowerCase() === 'x') {
        e.preventDefault();
        applyFlag('rejected');
      } else if (e.key.toLowerCase() === 'u') {
        e.preventDefault();
        applyFlag('unflagged');
      } else if (/^[0-5]$/.test(e.key)) {
        e.preventDefault();
        applyRating(Number(e.key));
      } else if (e.key === 'Escape') {
        if (skinPickerActive) {
          setSkinPickerActive(false);
        } else if (wbPickerActive) {
          setWbPickerActive(false);
        } else if (zoomScale > 1) {
          cycleZoom(1);
        } else if (photoFullscreen) {
          setPhotoFullscreen(false);
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        }
      }
    };

  useEffect(() => {
    const onKeyDown = (e) => keyDownHandlerRef.current?.(e);
    const onKeyUp = (e) => {
      if ((e.key === '\\' || e.code === 'Backslash') && holdOriginalRef.current) {
        holdOriginalRef.current = false;
        setShowOriginal(false);
      }
    };

    const onWindowBlur = () => {
      if (holdOriginalRef.current) {
        holdOriginalRef.current = false;
        setShowOriginal(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  const toggleSelectPhoto = (id, event = null) => {
    const isShift = Boolean(event?.shiftKey);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (isShift && lastClickedIdRef.current) {
        const start = visiblePhotos.findIndex((p) => p.id === lastClickedIdRef.current);
        const end = visiblePhotos.findIndex((p) => p.id === id);
        if (start >= 0 && end >= 0) {
          const lo = Math.min(start, end);
          const hi = Math.max(start, end);
          for (let i = lo; i <= hi; i += 1) {
            next.add(visiblePhotos[i].id);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastClickedIdRef.current = id;
  };

  const toggleSelectPhotoRef = useRef(toggleSelectPhoto);
  toggleSelectPhotoRef.current = toggleSelectPhoto;

  const handleCompareThumbSelect = useCallback((photoId) => {
    if (compareTargetSlot === 'left') setActiveId(photoId);
    else setCompareRightId(photoId);
  }, [compareTargetSlot]);

  const handleSingleThumbSelect = useCallback((photoId, e) => {
    setActiveId(photoId);
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      toggleSelectPhotoRef.current?.(photoId, e);
    } else {
      lastClickedIdRef.current = photoId;
    }
  }, []);

  const applyGridDragRange = (targetIdx) => {
    const st = gridDragRef.current;
    if (!st.active || st.anchorIdx < 0 || targetIdx < 0 || targetIdx === st.lastIdx) return;
    st.lastIdx = targetIdx;
    const lo = Math.min(st.anchorIdx, targetIdx);
    const hi = Math.max(st.anchorIdx, targetIdx);
    const next = new Set(st.baseSelected);
    for (let i = lo; i <= hi; i += 1) {
      const pid = visiblePhotos[i]?.id;
      if (!pid) continue;
      if (st.mode === 'add') next.add(pid);
      else next.delete(pid);
    }
    setSelectedIds(next);
  };

  const handleGridCardPointerDown = (e, photo, idx) => {
    if (e.target.closest('.edit-grid-check')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const st = gridDragRef.current;
    if (st.timer) clearTimeout(st.timer);
    st.active = false;
    st.pointerId = e.pointerId;
    st.startX = e.clientX;
    st.startY = e.clientY;
    st.anchorIdx = idx;
    st.lastIdx = -1;
    st.timer = setTimeout(() => {
      st.timer = null;
      st.active = true;
      st.baseSelected = new Set(selectedIds);
      st.mode = selectedIds.has(photo.id) ? 'remove' : 'add';
      lastClickedIdRef.current = photo.id;
      applyGridDragRange(idx);
    }, 280);
  };

  const handleGridPointerMove = (e) => {
    const st = gridDragRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (!st.active) {
      if (st.timer && Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 10) {
        clearTimeout(st.timer);
        st.timer = null;
      }
      return;
    }
    e.preventDefault();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const card = el?.closest?.('[data-grid-idx]');
    if (!card) return;
    const hitIdx = Number(card.getAttribute('data-grid-idx'));
    if (Number.isFinite(hitIdx)) applyGridDragRange(hitIdx);
  };

  const handleGridPointerEnd = (e) => {
    const st = gridDragRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    if (st.active) {
      st.active = false;
      st.suppressClickUntil = Date.now() + 350;
    }
    st.pointerId = null;
  };

  const handleImportXmpFiles = async (e) => {
    const pickedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (!pickedFiles.length || !photos.length) return;

    try {
      const xmpEntries = [];
      let cameFromZip = false;

      for (const f of pickedFiles) {
        const lower = (f.name || '').toLowerCase();
        if (lower.endsWith('.zip')) {
          cameFromZip = true;
          const ab = await f.arrayBuffer();
          const extracted = await extractXmpFilesFromZip(ab);
          xmpEntries.push(...extracted);
        } else if (lower.endsWith('.xmp')) {
          xmpEntries.push({ name: f.name, text: await f.text() });
        }
      }

      if (!xmpEntries.length) {
        showToast('No .xmp files found');
        return;
      }

      if (!cameFromZip && xmpEntries.length === 1) {
        const entry = xmpEntries[0];
        const { settings, rating } = parseXmpToEditSettings(entry.text);
        const baseName = stripFileExtension(entry.name).toLowerCase();
        const exactMatch = photos.find((p) => stripFileExtension(p.name).toLowerCase() === baseName);
        const targets = selectedIds.size > 0
          ? new Set(selectedIds)
          : (exactMatch ? new Set([exactMatch.id]) : (activePhoto ? new Set([activePhoto.id]) : new Set()));

        setPhotos((prev) => prev.map((p) => (
          targets.has(p.id)
            ? {
              ...p,
              settings: cloneEditSettings(settings),
              rating: rating !== null ? rating : p.rating,
            }
            : p
        )));

        const payload = { editSettings: settings };
        if (rating !== null) payload.rating = rating;
        if (targets.size === 1) {
          persistSinglePhotoCloud(Array.from(targets)[0], payload);
        } else {
          persistBatchPhotosCloud(targets, payload);
        }
        showToast(`Applied ${entry.name} to ${targets.size} ${targets.size === 1 ? 'photo' : 'photos'}`);
        return;
      }

      // Compute matches synchronously from current photosRef so React 18 batching never leaves updatesToSync empty.
      // Pass 1 consumes exact basename matches first so trailing-number fallback never leaks e.g. @starshots.id-2.xmp onto TMT-2.jpg.
      const currentPhotos = photosRef.current || photos;
      const matchedEntries = matchXmpEntriesToPhotos(currentPhotos, xmpEntries);
      const updatesById = new Map();
      for (const { photo: p, entry } of matchedEntries) {
        const hit = entry.parsed;
        updatesById.set(p.id, {
          id: p.id,
          editSettings: cloneEditSettings(hit.settings),
          rating: hit.rating !== null ? hit.rating : undefined,
        });
      }

      const updatesToSync = Array.from(updatesById.values());
      if (updatesToSync.length > 0) {
        setPhotos((prev) => prev.map((p) => {
          const upd = updatesById.get(p.id);
          if (!upd) return p;
          return {
            ...p,
            settings: upd.editSettings,
            rating: upd.rating !== undefined ? upd.rating : p.rating,
          };
        }));
      }

      if (activeSessionRef.current?.id && updatesToSync.length > 0) {
        setSyncStatus('saving');
        let idx = 0;
        const syncWorker = async () => {
          while (idx < updatesToSync.length) {
            const item = updatesToSync[idx];
            idx += 1;
            const payload = { editSettings: item.editSettings };
            if (item.rating !== undefined) payload.rating = item.rating;
            await persistSinglePhotoCloud(item.id, payload);
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, updatesToSync.length) }, () => syncWorker()));
      }

      showToast(`Matched ${updatesToSync.length} of ${xmpEntries.length} XMP files${cameFromZip ? ' (from ZIP)' : ''}`);
    } catch (err) {
      setError(err?.message || 'Could not import XMP / ZIP file.');
    }
  };

  const handleExportXmp = () => {
    if (!activePhoto) return;
    const base = stripFileExtension(activePhoto.name);
    const xml = buildXmpFromEditSettings(activePhoto.settings, {
      rating: activePhoto.rating,
      name: base,
    });
    const blob = new Blob([xml], { type: 'application/octet-stream' });
    triggerDownload(blob, `${base}.xmp`);
    showToast(`Exported ${base}.xmp`);
  };

  const openExportDialog = () => {
    if (!photos.length) return;
    setExportDestination(activeSession?.id ? 'drive' : 'zip');
    if (selectedIds.size > 0) setExportScope('selected');
    else if (counts.picked > 0) setExportScope('picked');
    else if (photos.length === 1) setExportScope('active');
    else setExportScope('all');
    setExportOpen(true);
  };

  const exportTargetPhotos = useMemo(() => {
    if (exportScope === 'active') return activePhoto ? [activePhoto] : [];
    if (exportScope === 'picked') return photos.filter((p) => p.flag === 'picked');
    if (exportScope === 'selected') return photos.filter((p) => selectedIds.has(p.id));
    return photos;
  }, [exportScope, photos, activePhoto, selectedIds]);

  const driveLinkedCount = useMemo(
    () => photos.reduce((acc, p) => acc + (p?.driveFileId ? 1 : 0), 0),
    [photos],
  );

  const missingLocalOriginals = useMemo(() => {
    void relinkVersion;
    if (!exportOpen || exportFormat !== 'jpeg') return [];
    const missing = [];
    for (const p of exportTargetPhotos) {
      if (!findLinkedLocalFile(p) && !p?.driveFileId) missing.push(p);
    }
    return missing;
  }, [exportOpen, exportFormat, exportTargetPhotos, findLinkedLocalFile, relinkVersion]);

  const resolveSourceBlobForExport = async (item, format) => {
    const localFile = findLinkedLocalFile(item);
    if (format === 'jpeg') {
      if (localFile) return localFile;
      if (item?.driveFileId && item?.cloudId) {
        const res = await fetch(
          `/api/cull-photo-image?id=${encodeURIComponent(item.cloudId)}&variant=full`,
          { credentials: 'include' },
        );
        if (!res.ok) {
          throw new Error(`Could not fetch original JPEG from Google Drive for "${item.name}" (HTTP ${res.status}).`);
        }
        return res.blob();
      }
      throw new Error(`Original file "${item.name}" is not linked. Please relink your original folder first.`);
    }
    if (localFile) return localFile;
    if (!item.proxyUrl) throw new Error(`Cloud preview unavailable for "${item.name}".`);
    const res = await fetch(item.proxyUrl, { credentials: 'include' });
    if (!res.ok) throw new Error(`Could not fetch cloud preview for ${item.name} (HTTP ${res.status}).`);
    return res.blob();
  };

  const galleryDeliveryId = String(activeSession?.delivery_id || '').trim();
  const galleryHeroPhotos = useMemo(() => normalizeHeroHighlights(galleryHighlights), [galleryHighlights]);
  const galleryRemainingHero = Math.max(0, MAX_HERO_HIGHLIGHTS - galleryHeroPhotos.length);

  useEffect(() => {
    setGalleryMenuOpen(false);
    if (!galleryDeliveryId) {
      setGalleryHighlights([]);
      return undefined;
    }
    let active = true;
    fetch(`/api/delivery-highlights?deliveryId=${encodeURIComponent(galleryDeliveryId)}`, {
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setGalleryHighlights(Array.isArray(data.highlights) ? data.highlights : []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [galleryDeliveryId]);

  useEffect(() => {
    if (!moreMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!galleryMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (galleryMenuRef.current && !galleryMenuRef.current.contains(e.target)) {
        setGalleryMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setGalleryMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [galleryMenuOpen]);

  useEffect(() => {
    if (!galleryMenuOpen) {
      setConfirmShuffleHero(false);
      return undefined;
    }
    if (!confirmShuffleHero) return undefined;
    const t = setTimeout(() => setConfirmShuffleHero(false), 4000);
    return () => clearTimeout(t);
  }, [galleryMenuOpen, confirmShuffleHero]);

  const handleSendToGallery = async () => {
    if (!galleryDeliveryId || galleryUploading) return;
    const targets = selectedIds.size > 0
      ? photos.filter((p) => selectedIds.has(p.id))
      : (activePhoto ? [activePhoto] : []);
    if (!targets.length) return;

    const plan = planHighlightUploadBatch(targets, 'peek', galleryHeroPhotos.length);
    if (plan.batch.length === 0) {
      setGalleryMenuOpen(false);
      showToast(`Hero Highlights is full (${MAX_HERO_HIGHLIGHTS}/${MAX_HERO_HIGHLIGHTS}). Manage in /db.`);
      return;
    }

    setGalleryMenuOpen(false);
    setError('');
    setGalleryUploading({ role: 'peek', done: 0, total: plan.batch.length });

    let uploadedCount = 0;
    let failedCount = 0;
    const preset = getHighlightCompressionPreset('peek');

    try {
      for (let i = 0; i < plan.batch.length; i += 1) {
        const photo = plan.batch[i];
        setGalleryUploading({ role: 'peek', done: i, total: plan.batch.length });
        try {
          const sourceBlob = await resolveSourceBlobForExport(photo, 'webp');
          const renderedBlob = await renderEditedImageBlob(sourceBlob, photo.settings, {
            format: 'webp',
            quality: preset.quality,
            maxEdge: preset.maxDim,
          });

          let width = photo.width || 0;
          let height = photo.height || 0;
          if (typeof createImageBitmap === 'function') {
            const bmp = await createImageBitmap(renderedBlob);
            width = bmp.width;
            height = bmp.height;
            bmp.close();
          }

          const outName = `${stripFileExtension(photo.name) || 'hero'}.webp`;
          const form = new FormData();
          form.append('deliveryId', galleryDeliveryId);
          form.append('role', 'peek');
          form.append('filename', outName);
          if (width > 0) form.append('width', String(width));
          if (height > 0) form.append('height', String(height));
          form.append('file', renderedBlob, outName);

          const res = await fetch('/api/delivery-highlight-upload', {
            method: 'POST',
            credentials: 'same-origin',
            body: form,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.ok || !data.highlight) {
            throw new Error(data?.error || `Upload failed (${res.status}).`);
          }
          uploadedCount += 1;
          setGalleryHighlights((prev) => [...prev, data.highlight]);
        } catch {
          failedCount += 1;
        }
      }

      if (uploadedCount > 0) {
        notifyDbRefresh();
      }

      if (failedCount > 0) {
        showToast(`Hero Highlights: added ${uploadedCount}, failed ${failedCount}`);
      } else if (plan.clipped) {
        showToast(`Added ${uploadedCount} to Hero Highlights (capped at ${MAX_HERO_HIGHLIGHTS})`);
      } else {
        showToast(`Added ${uploadedCount} ${uploadedCount === 1 ? 'photo' : 'photos'} to Hero Highlights`);
      }
    } finally {
      setGalleryUploading(null);
    }
  };

  const handleShuffleGalleryHero = async () => {
    if (!galleryDeliveryId || galleryUploading) return;
    const { batch, source } = pickEditShuffleCandidates(photos, MAX_HERO_HIGHLIGHTS);
    if (!batch.length) {
      setGalleryMenuOpen(false);
      showToast('No non-rejected photos available to shuffle');
      return;
    }

    if (galleryHeroPhotos.length > 0 && !confirmShuffleHero) {
      setConfirmShuffleHero(true);
      return;
    }

    setConfirmShuffleHero(false);
    setGalleryMenuOpen(false);
    setError('');
    setGalleryUploading({ role: 'peek', done: 0, total: batch.length });

    let uploadedCount = 0;
    let failedCount = 0;
    const preset = getHighlightCompressionPreset('peek');

    try {
      // Stage rendered WebP blobs BEFORE clearing existing Hero Highlights so expired/deleted
      // source previews can never wipe out existing client Hero photos.
      const staged = [];
      for (let i = 0; i < batch.length; i += 1) {
        const photo = batch[i];
        try {
          const sourceBlob = await resolveSourceBlobForExport(photo, 'webp');
          const renderedBlob = await renderEditedImageBlob(sourceBlob, photo.settings, {
            format: 'webp',
            quality: preset.quality,
            maxEdge: preset.maxDim,
          });

          let width = photo.width || 0;
          let height = photo.height || 0;
          if (typeof createImageBitmap === 'function') {
            const bmp = await createImageBitmap(renderedBlob);
            width = bmp.width;
            height = bmp.height;
            bmp.close();
          }

          staged.push({
            blob: renderedBlob,
            outName: `${stripFileExtension(photo.name) || `hero-${i + 1}`}.webp`,
            width,
            height,
          });
        } catch {
          failedCount += 1;
        }
      }

      if (!staged.length) {
        showToast('Source photos unavailable — existing Hero kept');
        return;
      }

      await fetch('/api/delivery-highlight-delete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId: galleryDeliveryId, clearAll: true }),
      }).catch(() => {});
      setGalleryHighlights([]);

      for (let i = 0; i < staged.length; i += 1) {
        const item = staged[i];
        setGalleryUploading({ role: 'peek', done: i, total: staged.length });
        try {
          const form = new FormData();
          form.append('deliveryId', galleryDeliveryId);
          form.append('role', 'peek');
          form.append('filename', item.outName);
          if (item.width > 0) form.append('width', String(item.width));
          if (item.height > 0) form.append('height', String(item.height));
          form.append('file', item.blob, item.outName);

          const res = await fetch('/api/delivery-highlight-upload', {
            method: 'POST',
            credentials: 'same-origin',
            body: form,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.ok || !data.highlight) {
            throw new Error(data?.error || `Upload failed (${res.status}).`);
          }
          uploadedCount += 1;
          setGalleryHighlights((prev) => [...prev, data.highlight]);
        } catch {
          failedCount += 1;
        }
      }

      if (uploadedCount > 0) {
        notifyDbRefresh();
      }
      if (failedCount > 0) {
        showToast(`Shuffled Hero: ${uploadedCount} added, ${failedCount} failed`);
      } else {
        const poolLabel = source === 'picked' ? 'picked [P]' : source === 'stars' ? 'storytelling ★' : 'non-rejected';
        showToast(`Shuffled ${uploadedCount} ${poolLabel} ${uploadedCount === 1 ? 'photo' : 'photos'} to Hero Highlights`);
      }
    } finally {
      setGalleryUploading(null);
    }
  };

  const handleRunExport = async () => {
    const list = exportTargetPhotos;
    if (!list.length || exportState) return;
    if (exportFormat === 'jpeg' && missingLocalOriginals.length > 0) {
      setError(`Missing ${missingLocalOriginals.length} original local JPEG ${missingLocalOriginals.length === 1 ? 'file' : 'files'}. Click "Relink Original Folder" first.`);
      return;
    }

    setExportOpen(false);
    setError('');
    const ext = exportFormat === 'webp' ? 'webp' : 'jpg';
    const formatLabel = exportFormat === 'webp' ? 'WebP' : 'JPEG';

    if (exportDestination === 'drive' && activeSession?.title) {
      const total = list.length;
      setExportState({ done: 0, total, part: 1, destination: 'drive' });
      try {
        const syncRes = await fetch('/api/google-drive-sync-folders', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deliveryId: activeSession.delivery_id || '',
            folderName: activeSession.title,
            createMissing: true,
          }),
        });
        const syncData = await syncRes.json().catch(() => ({}));
        if (!syncRes.ok || !syncData?.ok) {
          throw new Error(
            syncData?.needsConnect
              ? 'Google Drive is not connected. Click "☁ Drive" first to connect your studio Google account.'
              : (syncData?.error || 'Could not prepare Google Drive destination folder.'),
          );
        }
        const targetFolderId = syncData?.editedFolder?.id || '';
        if (!targetFolderId) {
          throw new Error(
            syncData?.stsRootFound
              ? `Could not create or access folder "${activeSession.title}" inside "@starshots.id".`
              : 'Root folder "@starshots.id" not found in Google Drive.',
          );
        }

        const prefetchQueue = createBoundedPrefetchQueue(
          list,
          (item) => resolveSourceBlobForExport(item, exportFormat),
          { concurrency: 3, maxRetries: 1, retryDelayMs: 600 },
        );
        let done = 0;
        let cursor = 0;
        const concurrency = 2;
        try {
          const uploadWorker = async () => {
            while (cursor < list.length) {
              const idx = cursor;
              cursor += 1;
              const item = list[idx];
              const sourceBlob = await prefetchQueue.take(idx);
              const bypass = shouldBypassWebGLRender({
                hasEdits: hasActiveEdits(item.settings),
                format: exportFormat,
                maxEdge: exportMaxEdge,
                quality: exportQuality,
                hasSource: Boolean(sourceBlob),
              });
              const outBlob = bypass
                ? sourceBlob
                : await renderEditedImageBlob(sourceBlob, item.settings, {
                    format: exportFormat,
                    quality: exportQuality,
                    maxEdge: exportMaxEdge,
                  });
              const outExt = bypass ? extFromMimeType(sourceBlob.type, ext) : ext;
              const outName = formatSequentialExportName({
                useSequential: useSequentialRename,
                prefix: renamePrefix,
                startNumber: renameStart,
                padLength: renamePad,
                index: idx,
                originalName: item.name,
                extension: outExt,
              });

              await withRetry(async () => {
                const form = new FormData();
                form.append('folderId', targetFolderId);
                form.append('folderName', activeSession.title);
                form.append('filename', outName);
                form.append('file', outBlob, outName);

                const upRes = await fetch('/api/google-drive-upload-photo', {
                  method: 'POST',
                  credentials: 'include',
                  body: form,
                });
                const upData = await upRes.json().catch(() => ({}));
                if (!upRes.ok || !upData?.ok) {
                  throw new Error(upData?.error || `Failed uploading ${outName} to Google Drive.`);
                }
              }, { maxRetries: 1, retryDelayMs: 600 });

              done += 1;
              setExportState({ done, total, part: 1, destination: 'drive' });
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(concurrency, list.length) }, () => uploadWorker()),
          );
        } finally {
          prefetchQueue.clear();
        }
        notifyDbRefresh('drive-export');
        showToast(`Exported ${total} ${formatLabel} photos directly to "@starshots.id/${activeSession.title}"`);
      } catch (err) {
        setError(err?.message || 'Direct Google Drive export failed.');
      } finally {
        setExportState(null);
      }
      return;
    }

    if (list.length === 1) {
      setExportState({ done: 0, total: 1, part: 1 });
      try {
        const item = list[0];
        const sourceBlob = await resolveSourceBlobForExport(item, exportFormat);
        const blob = await renderEditedImageBlob(sourceBlob, item.settings, {
          format: exportFormat,
          quality: exportQuality,
          maxEdge: exportMaxEdge,
        });
        const outName = formatSequentialExportName({
          useSequential: useSequentialRename,
          prefix: renamePrefix,
          startNumber: renameStart,
          padLength: renamePad,
          index: 0,
          originalName: item.name,
          extension: ext,
        });
        triggerDownload(blob, outName);
        showToast(`Exported ${outName} (${formatBytes(blob.size)})`);
      } catch (err) {
        setError(err?.message || 'Export failed.');
      } finally {
        setExportState(null);
      }
      return;
    }

    const total = list.length;
    const isLightweight = exportFormat === 'webp';
    const chunkSize = isLightweight ? EXPORT_LIGHTWEIGHT_CHUNK_SIZE : EXPORT_CHUNK_SIZE;
    const totalParts = Math.ceil(total / chunkSize);
    const concurrency = isLightweight ? 6 : 2;
    const zipBase = sanitizeExportZipBase(activeSession?.title) || 'StarShots';
    const suffix = isLightweight ? 'AI-1600' : 'JPEG';
    clearReadyZipParts();
    let done = 0;

    try {
      const builtParts = [];
      for (let part = 0; part < totalParts; part += 1) {
        const partOffset = part * chunkSize;
        const slice = list.slice(partOffset, partOffset + chunkSize);
        const entries = new Array(slice.length);
        let cursor = 0;

        const sliceQueue = createBoundedPrefetchQueue(
          slice,
          (item) => resolveSourceBlobForExport(item, exportFormat),
          { concurrency: isLightweight ? 6 : 3, maxRetries: 1, retryDelayMs: 600 },
        );
        try {
          const worker = async () => {
            while (cursor < slice.length) {
              const localIdx = cursor;
              cursor += 1;
              const globalIdx = partOffset + localIdx;
              const item = slice[localIdx];
              setExportState({ done, total, part: part + 1 });
              const sourceBlob = await sliceQueue.take(localIdx);
              const bypass = shouldBypassWebGLRender({
                hasEdits: hasActiveEdits(item.settings),
                format: exportFormat,
                maxEdge: exportMaxEdge,
                quality: exportQuality,
                hasSource: Boolean(sourceBlob),
              });
              let outBlob = sourceBlob;
              let outExt = ext;
              if (bypass) {
                outExt = extFromMimeType(sourceBlob.type, 'jpg');
              } else {
                outBlob = await renderEditedImageBlob(sourceBlob, item.settings, {
                  format: exportFormat,
                  quality: exportQuality,
                  maxEdge: exportMaxEdge,
                });
              }
              const bytes = new Uint8Array(await outBlob.arrayBuffer());
              const outName = formatSequentialExportName({
                useSequential: useSequentialRename,
                prefix: renamePrefix,
                startNumber: renameStart,
                padLength: renamePad,
                index: globalIdx,
                originalName: item.name,
                extension: outExt,
              });
              entries[localIdx] = { name: outName, content: bytes };
              done += 1;
              setExportState({ done, total, part: part + 1 });
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(concurrency, slice.length) }, () => worker()),
          );
        } finally {
          sliceQueue.clear();
        }

        const zipBytes = buildZipArchive(entries.filter(Boolean));
        const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
        const zipName = totalParts > 1
          ? `${zipBase} - ${suffix} (Part ${part + 1} of ${totalParts}).zip`
          : `${zipBase} - ${suffix} (${total} photos).zip`;

        if (totalParts === 1) {
          triggerDownload(zipBlob, zipName);
        } else {
          const url = URL.createObjectURL(zipBlob);
          builtParts.push({ name: zipName, url, size: zipBlob.size, count: slice.length });
        }
      }

      if (builtParts.length > 0) {
        setReadyZipParts(builtParts);
        // Auto-start Part 1; remaining parts stay ready as 1-tap buttons so Brave never drops them
        const a = document.createElement('a');
        a.href = builtParts[0].url;
        a.download = builtParts[0].name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      showToast(`Exported ${total} ${formatLabel} photos (${totalParts} ${totalParts === 1 ? 'ZIP' : 'ZIP parts'})`);
    } catch (err) {
      setError(err?.message || 'Batch export failed.');
    } finally {
      setExportState(null);
    }
  };

  const activeSettings = activePhoto?.settings || createDefaultEditSettings();
  const activeHsl = activeSettings.hsl?.[activeHslChannel] || { h: 0, s: 0, l: 0 };
  const activeChannelMeta = HSL_CHANNELS.find((c) => c.key === activeHslChannel) || HSL_CHANNELS[1];

  const hiddenInputs = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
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
      <input
        ref={xmpInputRef}
        type="file"
        accept=".xmp,.zip,application/rdf+xml,text/xml,application/zip"
        multiple
        hidden
        onChange={handleImportXmpFiles}
      />
      <input
        ref={relinkFolderInputRef}
        type="file"
        webkitdirectory=""
        directory=""
        multiple
        hidden
        onChange={handleRelinkOriginals}
      />
      <input
        ref={relinkFilesInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        hidden
        onChange={handleRelinkOriginals}
      />
    </>
  );

  // Cloud Event Sessions Home View
  if (workspaceMode === 'home') {
    return (
      <div className="edit-app">
        {hiddenInputs}
        <header className="edit-topbar">
          <div className="edit-topbar-left">
            <a className="edit-btn edit-btn-ghost" href="/db/">← /db</a>
            <div className="edit-brand">
              <span className="edit-brand-title">StarShots Editor</span>
              <span className="edit-brand-sub">Event Folders · WebP Cloud + Full-Res Relink Export</span>
            </div>
          </div>
          <div className="edit-topbar-right">
            {!authRequired ? (
              <button
                type="button"
                className="edit-btn edit-btn-ghost edit-hide-sm"
                disabled={cleaningR2}
                onClick={handleRunR2Cleanup}
                title="Remove expired previews & orphan files from R2"
              >
                {cleaningR2 ? 'Cleaning…' : 'Clean R2'}
              </button>
            ) : null}
            <button
              type="button"
              className="edit-btn edit-btn-ghost"
              onClick={handleStartQuickLocal}
            >
              Quick Local
            </button>
            {!authRequired ? (
              <button
                type="button"
                className="edit-btn edit-btn-primary"
                onClick={() => openNewSessionModal('db')}
              >
                + New Event / Test
              </button>
            ) : (
              <a className="edit-btn edit-btn-primary" href="/db/">Sign In</a>
            )}
          </div>
        </header>

        {error ? (
          <div className="edit-banner is-error">
            <span>{error}</span>
            <button type="button" className="edit-banner-close" onClick={() => setError('')}>×</button>
          </div>
        ) : null}

        <main className="edit-home">
          <div className="edit-home-inner">
            <div className="edit-home-head">
              <div>
                <h1>Event Sessions</h1>
                <p>
                  Pick an event folder to continue culling, editing, or uploading more batches (duplicates auto-skip).
                  All previews sync to R2 and every slider auto-saves to Supabase.
                </p>
              </div>
              <div className="edit-home-actions">
                {!authRequired ? (
                  <>
                    <button
                      type="button"
                      className="edit-btn edit-btn-primary"
                      onClick={() => openNewSessionModal('db')}
                    >
                      + From /db Event
                    </button>
                    <button
                      type="button"
                      className="edit-btn edit-btn-soft"
                      onClick={() => openNewSessionModal('test')}
                    >
                      + Test Folder
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {authRequired ? (
              <div className="edit-home-card is-notice">
                <strong>Admin sign-in required for Cloud Event Sessions.</strong>
                <span>Sign in via /db to sync sessions across devices and refreshes, or use Quick Local mode for RAM-only editing.</span>
                <a className="edit-btn edit-btn-primary" href="/db/">Open /db Login</a>
              </div>
            ) : sessionsLoading ? (
              <div className="edit-home-empty">Loading cloud event sessions…</div>
            ) : (
              <>
                <section className="edit-home-section">
                  <div className="edit-section-head">
                    <h2>Active Folders ({sessions.length})</h2>
                  </div>
                  {!sessions.length ? (
                    <div className="edit-home-empty">
                      <p>No active edit folders yet. Start an event from /db below or create a Test folder.</p>
                      <button
                        type="button"
                        className="edit-btn edit-btn-primary"
                        onClick={() => openNewSessionModal(selectableDbEvents.length ? 'db' : 'test')}
                      >
                        + Create First Folder
                      </button>
                    </div>
                  ) : (
                    <div className="edit-session-grid">
                      {sessions.map((s) => {
                        const total = Number(s.total || 0);
                        const picked = Number(s.picked || 0);
                        const rejected = Number(s.rejected || 0);
                        const bytes = Number(s.bytes || 0);
                        const linked = isLinkedDbSession(s);
                        return (
                          <div
                            key={s.id}
                            className="edit-session-card"
                            role="button"
                            tabIndex={0}
                            onClick={() => openCloudSession(s.id)}
                            onKeyDown={(ev) => {
                              if (ev.key === 'Enter' || ev.key === ' ') {
                                ev.preventDefault();
                                openCloudSession(s.id);
                              }
                            }}
                          >
                            <div className="edit-session-top">
                              <span className="edit-session-title">
                                {s.title || 'Untitled Event'}
                                {offlineSavedIds.has(String(s.id)) && (
                                  <span className="edit-offline-badge">Offline</span>
                                )}
                              </span>
                              <button
                                type="button"
                                className="edit-session-del"
                                title="Delete session & R2 previews"
                                aria-label={`Delete ${s.title || 'session'}`}
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setDeleteTarget(s);
                                }}
                              >
                                ×
                              </button>
                            </div>
                            <div className="edit-session-badges">
                              <span className={`edit-kind-pill ${linked ? 'is-db' : 'is-test'}`}>
                                {linked ? '/db Event' : 'Test Folder'}
                              </span>
                              <span className="edit-session-date">{formatShortDate(s.updated_at || s.created_at)}</span>
                            </div>
                            <div className="edit-session-stats">
                              <span>{total} {total === 1 ? 'photo' : 'photos'}</span>
                              {picked > 0 ? <span className="is-picked">{picked} picked</span> : null}
                              {rejected > 0 ? <span className="is-rejected">{rejected} rejected</span> : null}
                              {bytes > 0 ? <span className="edit-session-bytes">{formatBytes(bytes)}</span> : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {sortedReadyEvents.length > 0 ? (
                  <section className="edit-home-section">
                    <div className="edit-section-head">
                      <h2>Ready from /db ({sortedReadyEvents.length})</h2>
                      <span className="edit-section-sub">Newest events first — click Start Edits to begin</span>
                    </div>
                    <div className="edit-ready-grid">
                      {sortedReadyEvents.slice(0, 12).map((ev) => {
                        const evKey = ev.key || ev.event_key || ev.delivery_id || ev.title;
                        const busy = startingEventKey === evKey;
                        return (
                          <div key={evKey} className="edit-ready-card">
                            <div className="edit-ready-meta">
                              <span className="edit-ready-title">{ev.title || ev.client_name || 'Untitled Event'}</span>
                              <span className="edit-ready-sub">
                                {[ev.event_date ? formatShortDate(ev.event_date) : '', ev.session_label || ''].filter(Boolean).join(' · ') || 'Event in /db'}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="edit-btn edit-btn-soft"
                              disabled={Boolean(startingEventKey)}
                              onClick={() => handleStartReadyEvent(ev)}
                            >
                              {busy ? 'Opening…' : 'Start Edits'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </div>
        </main>

        {newSessionOpen ? (
          <div className="edit-modal-backdrop" onClick={() => setNewSessionOpen(false)}>
            <form className="edit-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateSession}>
              <div className="edit-modal-head">
                <h2>New Edit Folder</h2>
                <button type="button" className="edit-banner-close" onClick={() => setNewSessionOpen(false)}>×</button>
              </div>
              <div className="edit-modal-body">
                <div className="edit-scope-row">
                  <button
                    type="button"
                    className={`edit-chip ${newSessionKind === 'db' ? 'is-active' : ''}`}
                    disabled={!selectableDbEvents.length}
                    onClick={() => {
                      setNewSessionKind('db');
                      if (!selectedDbEventKey && selectableDbEvents[0]) {
                        setSelectedDbEventKey(selectableDbEvents[0].optionKey);
                        setNewSessionTitle(selectableDbEvents[0].title);
                      }
                    }}
                  >
                    Link /db Event ({selectableDbEvents.length})
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${newSessionKind === 'test' ? 'is-active' : ''}`}
                    onClick={() => {
                      setNewSessionKind('test');
                      setSelectedDbEventKey('');
                      setNewSessionTitle('');
                    }}
                  >
                    Test / Standalone Folder
                  </button>
                </div>

                {newSessionKind === 'db' ? (
                  <div className="edit-field">
                    <label htmlFor="edit-db-event-select">Select Event from /db (Newest First)</label>
                    <select
                      id="edit-db-event-select"
                      className="edit-input"
                      value={selectedDbEventKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedDbEventKey(val);
                        const found = selectableDbEvents.find((ev) => ev.optionKey === val);
                        if (found) setNewSessionTitle(found.title);
                      }}
                    >
                      {selectableDbEvents.map((ev) => (
                        <option key={ev.optionKey} value={ev.optionKey}>
                          {ev.title}{ev.event_date ? ` (${ev.event_date})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className="edit-field">
                  <label htmlFor="edit-new-session-title">
                    {newSessionKind === 'db' ? 'Folder Name' : 'Test / Standalone Name'}
                  </label>
                  <input
                    id="edit-new-session-title"
                    type="text"
                    className="edit-input"
                    placeholder={newSessionKind === 'db' ? 'e.g. Lyra 1st Birthday' : 'e.g. Test Shoot — 50 Photos'}
                    value={newSessionTitle}
                    onChange={(e) => setNewSessionTitle(e.target.value)}
                    autoFocus={newSessionKind === 'test'}
                  />
                </div>
              </div>
              <div className="edit-modal-foot">
                <button type="button" className="edit-btn edit-btn-ghost" onClick={() => setNewSessionOpen(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="edit-btn edit-btn-primary"
                  disabled={!newSessionTitle.trim() || creatingSession}
                >
                  {creatingSession ? 'Opening…' : 'Start Edits'}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {deleteTarget ? (
          <div className="edit-modal-backdrop" onClick={() => !deletingSession && setDeleteTarget(null)}>
            <div className="edit-modal" onClick={(e) => e.stopPropagation()}>
              <div className="edit-modal-head">
                <h2>Delete Edit Folder?</h2>
                <button type="button" className="edit-banner-close" onClick={() => !deletingSession && setDeleteTarget(null)}>×</button>
              </div>
              <div className="edit-modal-body">
                <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--edit-muted)', lineHeight: 1.5 }}>
                  This will delete <strong style={{ color: 'var(--edit-text)' }}>{deleteTarget.title}</strong>,
                  all saved slider edits, and its R2 WebP previews. Your local original JPEGs on MatePad are untouched.
                </p>
              </div>
              <div className="edit-modal-foot">
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={deletingSession}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="edit-btn edit-btn-danger"
                  disabled={deletingSession}
                  onClick={handleConfirmDeleteSession}
                >
                  {deletingSession ? 'Deleting…' : 'Delete Folder'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

      {toast ? <div className="edit-toast">{toast}</div> : null}
      </div>
    );
  }

  // Editor & Culling Workspace View
  return (
    <div className={`edit-app ${photoFullscreen ? 'is-photo-fullscreen' : ''}`}>
      {hiddenInputs}
      <header className="edit-topbar">
        <div className="edit-topbar-left">
          <button type="button" className="edit-btn edit-btn-ghost" onClick={handleBackToSessions}>
            ← Events
          </button>
          <div className="edit-brand">
            <div className="edit-brand-row">
              <span className="edit-brand-title">
                {activeSession ? activeSession.title : 'Quick Local Editor'}
              </span>
              {activeSession ? (
                pendingSyncCount > 0 ? (
                  <button
                    type="button"
                    className="edit-sync-pill is-offline is-clickable"
                    onClick={() => flushPendingOfflineOps({ silent: false })}
                    title="Click to sync pending offline edits to Cloud"
                  >
                    {syncStatus === 'saving'
                      ? `Syncing (${pendingSyncCount})…`
                      : `Offline · ${pendingSyncCount} pending`}
                  </button>
                ) : (
                  <span className={`edit-sync-pill is-${syncStatus}`}>
                    {syncStatus === 'saving'
                      ? 'Saving…'
                      : syncStatus === 'offline'
                        ? 'Offline Mode'
                        : syncStatus === 'error'
                          ? 'Sync Error'
                          : 'Cloud Synced'}
                  </span>
                )
              ) : (
                <span className="edit-sync-pill is-local">Local RAM</span>
              )}
            </div>
            <span className="edit-brand-sub">
              {loadProgress
                ? `${loadProgress.label} ${loadProgress.done} / ${loadProgress.total}${loadProgress.skipped ? ` (${loadProgress.skipped} skipped)` : ''}…`
                : sessionLoading
                  ? 'Loading event from Cloud…'
                  : activePhoto
                    ? `${activePhoto.name}${activePhoto.width ? ` · ${activePhoto.width}×${activePhoto.height}` : ''}${activePhoto.proxyBytes ? ` (WebP ${formatBytes(activePhoto.proxyBytes)})` : ''}`
                    : activeSession
                      ? 'Upload JPEG batches (100–200 at a time or whole folder; duplicates auto-skip)'
                      : 'Local WebGL Editor · WebP Preview → JPEG Fine Export'}
            </span>
          </div>
        </div>
        <div className="edit-topbar-right">
          {loadProgress ? (
            <button
              type="button"
              className="edit-btn edit-btn-danger"
              onClick={() => { uploadAbortRef.current = true; }}
            >
              Stop Upload
            </button>
          ) : (
            <>
              {activeSession && (
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  onClick={() => setDriveModalMode('import')}
                  title="Import photos & EXIF from Google Drive (FULL RAW, @starshots.id, or any folder)"
                >
                  ☁ Drive
                </button>
              )}
              {galleryDeliveryId && photos.length > 0 && (
                <div className="edit-gallery-menu-wrap" ref={galleryMenuRef}>
                  <button
                    type="button"
                    className={`edit-btn edit-btn-ghost${galleryHeroPhotos.length > 0 ? ' is-gallery-set' : ''}`}
                    onClick={() => setGalleryMenuOpen((v) => !v)}
                    disabled={Boolean(galleryUploading || exportState)}
                    title="Send current edited photo(s) directly to Client Gallery Hero"
                  >
                    {galleryUploading
                      ? `Sending ${galleryUploading.done + 1}/${galleryUploading.total}…`
                      : '✦ Gallery'}
                  </button>
                  {galleryMenuOpen ? (
                    <div className="edit-gallery-popover" role="menu">
                      <div className="edit-gallery-popover-head">
                        <span>Client Gallery Hero</span>
                        <span className="edit-gallery-popover-badge">
                          {galleryHeroPhotos.length}/{MAX_HERO_HIGHLIGHTS} Hero
                        </span>
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        className="edit-gallery-popover-btn"
                        disabled={(!activePhoto && selectedIds.size === 0) || galleryRemainingHero <= 0}
                        onClick={handleSendToGallery}
                      >
                        <strong>
                          {galleryRemainingHero <= 0
                            ? `Hero Full (${MAX_HERO_HIGHLIGHTS}/${MAX_HERO_HIGHLIGHTS})`
                            : selectedIds.size > 0
                              ? `Add ${selectedIds.size} Selected to Hero`
                              : 'Add Active to Hero'}
                        </strong>
                        <span>
                          {galleryRemainingHero <= 0
                            ? 'Remove one in /db or use Shuffle below'
                            : `1600px WebP · ${galleryRemainingHero} ${galleryRemainingHero === 1 ? 'slot' : 'slots'} left`}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={`edit-gallery-popover-btn${confirmShuffleHero ? ' is-confirm' : ''}`}
                        disabled={!photos.some((p) => p.flag !== 'rejected')}
                        onClick={handleShuffleGalleryHero}
                      >
                        <strong>
                          {confirmShuffleHero
                            ? `Replace ${galleryHeroPhotos.length} Existing Hero?`
                            : `Smart Shuffle Hero (Max ${MAX_HERO_HIGHLIGHTS})`}
                        </strong>
                        <span>
                          {!photos.some((p) => p.flag !== 'rejected')
                            ? 'No available source photos'
                            : confirmShuffleHero
                              ? 'Tap again to replace existing Hero photos'
                              : counts.picked > 0
                                ? `Strict [P] pool (${counts.picked} picked)`
                                : photos.some((p) => p.flag !== 'rejected' && Number(p.rating || 0) > 0)
                                  ? 'Storytelling ★ mix · skips rejected'
                                  : 'Random non-rejected photos'}
                        </span>
                      </button>
                      <p className="edit-gallery-popover-foot">
                        Renders live edits as WebP · Manage or remove anytime in /db
                      </p>
                    </div>
                  ) : null}
                </div>
              )}
              <div className="edit-gallery-menu-wrap" ref={moreMenuRef}>
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  disabled={Boolean(exportState)}
                  aria-label="More actions"
                  title="More actions (+ Photos, Folder, XMP, Rename Drive, Offline)"
                >
                  ⋯
                </button>
                {moreMenuOpen ? (
                  <div className="edit-more-popover" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="edit-more-item"
                      onClick={() => { setMoreMenuOpen(false); fileInputRef.current?.click(); }}
                    >
                      + Add Photos (Device)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="edit-more-item"
                      onClick={() => { setMoreMenuOpen(false); folderInputRef.current?.click(); }}
                    >
                      + Add Folder (Device)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="edit-more-item"
                      disabled={!photos.length}
                      onClick={() => { setMoreMenuOpen(false); xmpInputRef.current?.click(); }}
                    >
                      Import XMP / ZIP
                    </button>
                    {activeSession && driveLinkedCount > 0 ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="edit-more-item"
                        onClick={() => { setMoreMenuOpen(false); setDriveModalMode('rename'); }}
                      >
                        Rename Drive (EXIF Order)
                      </button>
                    ) : null}
                    {activeSession && photos.length > 0 ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="edit-more-item"
                        disabled={Boolean(offlineCacheProgress)}
                        onClick={() => { setMoreMenuOpen(false); handleSaveEventOffline(); }}
                      >
                        {offlineCacheProgress
                          ? `Caching ${offlineCacheProgress.done}/${offlineCacheProgress.total}`
                          : offlineSavedIds.has(String(activeSession.id))
                            ? '✓ Remove Offline Cache'
                            : '↓ Save Event Offline'}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          )}
          {photos.length > 0 ? (
            <>
              <button
                type="button"
                className="edit-btn edit-btn-primary"
                onClick={openExportDialog}
                disabled={Boolean(exportState)}
              >
                {exportState
                  ? `Exporting ${exportState.done}/${exportState.total}…`
                  : `Export (${counts.picked > 0 ? `${counts.picked} Picked` : photos.length})`}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {error ? (
        <div className="edit-banner is-error">
          <span>{error}</span>
          <button type="button" className="edit-banner-close" onClick={() => setError('')}>×</button>
        </div>
      ) : null}
      {readyZipParts.length > 0 ? (
        <div className="edit-zip-ready-banner" role="status">
          <div className="edit-zip-ready-list">
            <strong>ZIP Parts Ready:</strong>
            {readyZipParts.map((part, pIdx) => (
              <a
                key={part.name}
                className="edit-btn edit-btn-soft"
                href={part.url}
                download={part.name}
              >
                Part {pIdx + 1}/{readyZipParts.length} ({formatBytes(part.size)})
              </a>
            ))}
          </div>
          <button type="button" className="edit-btn edit-btn-ghost" onClick={clearReadyZipParts}>
            Done
          </button>
        </div>
      ) : null}

      {sessionLoading ? (
        <main className="edit-empty">
          <div className="edit-empty-card">
            <h1>Loading Event…</h1>
            <p>Fetching cloud previews, flags, ratings, and saved WebGL slider settings.</p>
          </div>
        </main>
      ) : !photos.length ? (
        <main className="edit-empty">
          <div className="edit-empty-card">
            <h1>{activeSession ? activeSession.title : 'Quick Local Editor'}</h1>
            <p>
              {activeSession
                ? 'Import photos directly from Google Drive (FULL RAW or @starshots.id, zero R2 storage), or upload local JPEG files from your device.'
                : 'Load local JPEG files from your MatePad for instant RAM-only WebGL editing (not saved to Cloud).'}
            </p>
            <div className="edit-empty-actions">
              {activeSession ? (
                <button type="button" className="edit-btn edit-btn-primary" onClick={() => setDriveModalMode('import')}>
                  ☁ Import from Drive
                </button>
              ) : null}
              <button
                type="button"
                className={`edit-btn ${activeSession ? 'edit-btn-soft' : 'edit-btn-primary'}`}
                onClick={() => fileInputRef.current?.click()}
              >
                Select JPEG Photos
              </button>
              <button type="button" className="edit-btn edit-btn-soft" onClick={() => folderInputRef.current?.click()}>
                Select Folder
              </button>
            </div>
            <p className="edit-empty-tip">
              Shortcuts: ←/→ navigate · P Pick · X Reject · Z Zoom · C Compare · G Grid · Tab Fullscreen · Ctrl+Z Undo
            </p>
          </div>
        </main>
      ) : (
        <div className="edit-workspace">
          <section className="edit-stage-col">
            <div className="edit-subbar">
              <div className="edit-subbar-group">
                <div className="edit-icon-group" role="group" aria-label="View Mode">
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${viewMode === 'single' ? 'is-active' : ''}`}
                    onClick={() => setViewMode('single')}
                    title="Single View"
                    aria-label="Single View"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.75" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${viewMode === 'grid' ? 'is-active' : ''}`}
                    onClick={() => setViewMode('grid')}
                    title="Grid View (G)"
                    aria-label="Grid View"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1" />
                      <rect x="9" y="2.25" width="4.75" height="4.75" rx="1" />
                      <rect x="2.25" y="9" width="4.75" height="4.75" rx="1" />
                      <rect x="9" y="9" width="4.75" height="4.75" rx="1" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${viewMode === 'compare' ? 'is-active' : ''}`}
                    disabled={visiblePhotos.length < 2}
                    onClick={() => setViewMode((m) => (m === 'compare' ? 'single' : 'compare'))}
                    title="Side-by-Side Compare (C)"
                    aria-label="Compare View"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.75" />
                      <line x1="8" y1="2.75" x2="8" y2="13.25" />
                    </svg>
                  </button>
                </div>
                {viewMode === 'single' ? (
                  <button
                    type="button"
                    className={`edit-chip ${zoomScale > 1 ? 'is-active' : ''}`}
                    onClick={() => cycleZoom()}
                    title="Cycle Zoom 100% / 200% / 300% (Z)"
                  >
                    {zoomScale === 1 ? 'Zoom' : `${zoomScale * 100}%`}
                  </button>
                ) : null}
                <span className="edit-sep" />
                {[
                  { id: 'all', label: `All (${counts.total})` },
                  { id: 'picked', label: `Picked (${counts.picked})` },
                  { id: 'edited', label: `Edited (${counts.edited})` },
                  { id: 'rejected', label: `Rejected (${counts.rejected})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`edit-chip ${filterMode === f.id ? 'is-active' : ''}`}
                    onClick={() => setFilterMode(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  ref={starFilterBtnRef}
                  type="button"
                  className={`edit-chip edit-star-filter-btn ${starFilterVal > 0 ? 'is-star-active' : ''} ${starFilterOpen ? 'is-open' : ''}`}
                  onClick={toggleStarFilterPopover}
                  title="Filter by Star Rating"
                  aria-label="Filter by Star Rating"
                  aria-expanded={starFilterOpen}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 3h12l-4.6 5.2v4.1l-2.8 1.2V8.2L2 3Z" />
                  </svg>
                  {starFilterVal > 0 ? (
                    <span className="edit-star-filter-label">
                      {starFilterOp === 'gte' ? '≥' : starFilterOp === 'eq' ? '=' : '≤'} ★{starFilterVal}
                    </span>
                  ) : (
                    <span className="edit-star-filter-glyph">★</span>
                  )}
                </button>
                {starFilterOpen && typeof document !== 'undefined'
                  ? createPortal(
                      <div
                        ref={starFilterPopoverRef}
                        className="edit-star-filter-popover"
                        style={{ top: `${starFilterPos.top}px`, left: `${starFilterPos.left}px` }}
                        role="dialog"
                        aria-label="Star Rating Filter"
                      >
                        <div className="edit-sf-head">
                          <span className="edit-sf-title">Star Rating Filter</span>
                          {starFilterVal > 0 ? (
                            <button
                              type="button"
                              className="edit-sf-clear"
                              onClick={() => {
                                setStarFilterVal(0);
                                setStarFilterOp('gte');
                              }}
                            >
                              Clear
                            </button>
                          ) : null}
                        </div>
                        <div className="edit-sf-ops" role="group" aria-label="Comparison operator">
                          {[
                            { id: 'gte', symbol: '≥', label: 'At least' },
                            { id: 'eq', symbol: '=', label: 'Equal' },
                            { id: 'lte', symbol: '≤', label: 'At most' },
                          ].map((op) => (
                            <button
                              key={op.id}
                              type="button"
                              className={`edit-sf-op ${starFilterOp === op.id ? 'is-active' : ''}`}
                              onClick={() => setStarFilterOp(op.id)}
                              title={op.label}
                            >
                              <span>{op.symbol}</span>
                              <small>{op.label}</small>
                            </button>
                          ))}
                        </div>
                        <div className="edit-sf-vals" role="group" aria-label="Star count">
                          <button
                            type="button"
                            className={`edit-sf-val ${starFilterVal === 0 ? 'is-active' : ''}`}
                            onClick={() => {
                              setStarFilterVal(0);
                              setStarFilterOpen(false);
                            }}
                          >
                            Any
                          </button>
                          {[1, 2, 3, 4, 5].map((n) => (
                            <button
                              key={n}
                              type="button"
                              className={`edit-sf-val ${starFilterVal === n ? 'is-active' : ''}`}
                              onClick={() => {
                                setStarFilterVal(n);
                                setStarFilterOpen(false);
                              }}
                            >
                              ★{n}
                            </button>
                          ))}
                        </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>

              <div className="edit-subbar-group">
                {selectedIds.size > 0 ? (
                  <>
                    <span className="edit-sel-count">{selectedIds.size} selected</span>
                    <button
                      type="button"
                      className="edit-chip"
                      onClick={() => setSelectedIds(new Set(visiblePhotos.map((p) => p.id)))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="edit-chip"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Clear
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="edit-chip edit-chip-icon"
                  disabled={!undoStack.length}
                  onClick={handleUndo}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                >
                  ↶
                </button>
                <button
                  type="button"
                  className="edit-chip edit-chip-icon"
                  disabled={!redoStack.length}
                  onClick={handleRedo}
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo"
                >
                  ↷
                </button>
                <div className="edit-flag-group" role="group" aria-label="Cull Flag">
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${activePhoto?.flag === 'picked' ? 'is-picked' : ''}`}
                    onClick={() => applyFlag(activePhoto?.flag === 'picked' ? 'unflagged' : 'picked')}
                    title="Pick (P)"
                    aria-label="Pick"
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3.5 2.5v11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                      <path d="M4 3h8.5l-1.8 3.25L12.5 9.5H4V3Z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${!activePhoto?.flag || activePhoto?.flag === 'unflagged' ? 'is-unflagged' : ''}`}
                    onClick={() => applyFlag('unflagged')}
                    title="Unflagged (U)"
                    aria-label="Unflagged"
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3.5 2.5v11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                      <path d="M4 3h8.5l-1.8 3.25L12.5 9.5H4V3Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`edit-chip edit-chip-icon ${activePhoto?.flag === 'rejected' ? 'is-rejected' : ''}`}
                    onClick={() => applyFlag(activePhoto?.flag === 'rejected' ? 'unflagged' : 'rejected')}
                    title="Reject (X)"
                    aria-label="Reject"
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3.5 2.5v11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                      <path d="M4 3h8.5l-1.8 3.25L12.5 9.5H4V3Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                      <path d="M6.4 4.8l2.7 2.9M9.1 4.8l-2.7 2.9" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
                <div className="edit-stars" title="Star Rating (0–5)">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`edit-star ${(activePhoto?.rating || 0) >= n ? 'is-on' : ''}`}
                      onClick={() => applyRating(activePhoto?.rating === n ? 0 : n)}
                      aria-label={`Rate ${n} stars`}
                    >
                      ★
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`edit-chip edit-chip-icon ${inspectorHidden ? 'is-active' : ''}`}
                  onClick={() => setInspectorHidden((v) => !v)}
                  title={inspectorHidden ? 'Show Panel' : 'Hide Panel'}
                  aria-label={inspectorHidden ? 'Show Panel' : 'Hide Panel'}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <rect x="2" y="2.75" width="12" height="10.5" rx="1.75" />
                    <line x1="10" y1="2.75" x2="10" y2="13.25" />
                    {!inspectorHidden ? (
                      <rect x="10.5" y="3.25" width="3" height="9.5" rx="0.5" fill="currentColor" stroke="none" opacity="0.55" />
                    ) : null}
                  </svg>
                </button>
              </div>
            </div>

            {viewMode === 'grid' ? (
              <div className="edit-grid-wrap">
                {!visiblePhotos.length ? (
                  <div className="edit-grid-empty">
                    <span>No photos match this filter.</span>
                    {hasActiveFilter ? (
                      <button type="button" className="edit-chip is-active" onClick={resetAllFilters}>
                        Reset Filters
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="edit-grid"
                    onPointerMove={handleGridPointerMove}
                    onPointerUp={handleGridPointerEnd}
                    onPointerCancel={handleGridPointerEnd}
                  >
                    {visiblePhotos.map((p, pIdx) => {
                      const isActive = p.id === activePhoto?.id;
                      const isSelected = selectedIds.has(p.id);
                      const edited = hasActiveEdits(p.settings);
                      return (
                        <div
                          key={p.id}
                          data-grid-idx={pIdx}
                          className={`edit-grid-card ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${p.flag === 'rejected' ? 'is-rejected' : ''}`}
                          onPointerDown={(e) => handleGridCardPointerDown(e, p, pIdx)}
                          onClick={(e) => {
                            if (Date.now() < gridDragRef.current.suppressClickUntil) {
                              e.preventDefault();
                              return;
                            }
                            setActiveId(p.id);
                            if (e.ctrlKey || e.metaKey || e.shiftKey || selectedIds.size > 0) {
                              toggleSelectPhoto(p.id, e);
                            } else {
                              lastClickedIdRef.current = p.id;
                            }
                          }}
                          onDoubleClick={() => {
                            setActiveId(p.id);
                            setViewMode('single');
                          }}
                        >
                          <div className="edit-grid-thumb">
                            {p.thumbUrl ? <img src={p.thumbUrl} alt={p.name} loading="lazy" /> : null}
                            <button
                              type="button"
                              className={`edit-grid-check ${isSelected ? 'is-checked' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectPhoto(p.id, e);
                              }}
                              aria-label={`Select ${p.name}`}
                            >
                              {isSelected ? '✓' : ''}
                            </button>
                            {p.flag === 'picked' ? <span className="edit-badge is-picked">P</span> : null}
                            {p.flag === 'rejected' ? <span className="edit-badge is-rejected">X</span> : null}
                            {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
                          </div>
                          <div className="edit-grid-meta">
                            <span className="edit-grid-name">{stripFileExtension(p.name)}</span>
                            {p.rating > 0 ? <span className="edit-grid-stars">{'★'.repeat(p.rating)}</span> : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : viewMode === 'compare' ? (
              <>
                <div className="edit-compare-bar">
                  <div className="edit-subbar-group">
                    <button
                      type="button"
                      className={`edit-chip ${compareTargetSlot === 'left' ? 'is-active' : ''}`}
                      onClick={() => setCompareTargetSlot('left')}
                    >
                      Filmstrip → Left (A)
                    </button>
                    <button
                      type="button"
                      className={`edit-chip ${compareTargetSlot === 'right' ? 'is-active' : ''}`}
                      onClick={() => setCompareTargetSlot('right')}
                    >
                      Filmstrip → Right (B)
                    </button>
                  </div>
                  <div className="edit-subbar-group">
                    <button type="button" className="edit-chip" onClick={handleSwapCompare}>
                      Swap A ↔ B
                    </button>
                    <button type="button" className="edit-chip" onClick={() => stepCompareRight(1)}>
                      Next B →
                    </button>
                  </div>
                </div>
                <div className="edit-compare-grid">
                  {[
                    { slot: 'left', label: 'A', photo: activePhoto },
                    { slot: 'right', label: 'B', photo: compareRightPhoto },
                  ].map(({ slot, label, photo }) => (
                    <div
                      key={slot}
                      className={`edit-compare-pane ${compareTargetSlot === slot ? 'is-focused' : ''}`}
                      onClick={() => setCompareTargetSlot(slot)}
                    >
                      {photo ? (
                        <>
                          <div className="edit-compare-img-wrap">
                            {photo.proxyUrl ? <img src={photo.proxyUrl} alt={photo.name} /> : null}
                            <span className="edit-compare-tag">{label}</span>
                            {photo.flag === 'picked' ? <span className="edit-badge is-picked">PICKED</span> : null}
                            {photo.flag === 'rejected' ? <span className="edit-badge is-rejected">REJECTED</span> : null}
                          </div>
                          <div className="edit-compare-foot">
                            <span className="edit-compare-name" title={photo.name}>{photo.name}</span>
                            <div className="edit-compare-actions">
                              <button
                                type="button"
                                className={`edit-chip ${photo.flag === 'picked' ? 'is-picked' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyFlag(photo.flag === 'picked' ? 'unflagged' : 'picked', [photo.id]);
                                }}
                              >
                                ✓ Pick
                              </button>
                              <button
                                type="button"
                                className={`edit-chip ${photo.flag === 'rejected' ? 'is-rejected' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyFlag(photo.flag === 'rejected' ? 'unflagged' : 'rejected', [photo.id]);
                                }}
                              >
                                ✕ Reject
                              </button>
                              <button
                                type="button"
                                className="edit-chip"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveId(photo.id);
                                  setViewMode('single');
                                }}
                              >
                                Edit
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="edit-grid-empty">Select another photo to compare.</div>
                      )}
                    </div>
                  ))}
                </div>

                {visiblePhotos.length > 1 ? (
                  <div ref={filmstripRef} className="edit-filmstrip" role="listbox" aria-label="Loaded photos">
                    {visiblePhotos.map((p) => (
                      <FilmstripThumb
                        key={p.id}
                        id={p.id}
                        name={p.name}
                        thumbUrl={p.thumbUrl}
                        flag={p.flag}
                        edited={hasActiveEdits(p.settings)}
                        isActive={p.id === activePhoto?.id}
                        isSelected={p.id === compareRightPhoto?.id}
                        onSelect={handleCompareThumbSelect}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div
                  className={`edit-canvas-wrap ${zoomScale > 1 ? 'is-zoomed' : ''} ${wbPickerActive || skinPickerActive ? 'is-wb-picker' : ''}`}
                  onPointerDown={handleStagePointerDown}
                  onPointerMove={handleStagePointerMove}
                  onPointerUp={handleStagePointerUp}
                  onPointerLeave={handleStagePointerUp}
                  onPointerCancel={handleStagePointerUp}
                  onDoubleClick={() => cycleZoom(zoomScale === 1 ? 2 : 1)}
                >
                  {visiblePhotos.length ? (
                    <>
                      <canvas
                        ref={canvasRef}
                        className="edit-canvas"
                        style={
                          zoomScale > 1
                            ? { transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomScale})` }
                            : undefined
                        }
                      />
                      <div className={`edit-ba-pill ${showOriginal || wbPickerActive || skinPickerActive ? 'is-before' : ''}`}>
                        {skinPickerActive
                          ? 'Tap a cheek or forehead on this reference photo · Esc to cancel'
                          : wbPickerActive
                            ? 'Tap a neutral white or gray area on the photo · Esc to cancel'
                          : zoomScale > 1
                            ? `Zoom ${zoomScale * 100}% · Drag to pan · Double-tap or Z to fit`
                            : showOriginal
                              ? 'Original (Before)'
                              : isCoarsePointer
                                ? 'Swipe ←/→ · Hold Before or photo'
                                : 'Hold \\ for Original · Tab for Fullscreen · Z to Zoom'}
                      </div>
                      <button
                        type="button"
                        className={`edit-before-btn ${showOriginal ? 'is-before' : ''}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setShowOriginal(true);
                        }}
                        onPointerUp={(e) => {
                          e.stopPropagation();
                          setShowOriginal(false);
                        }}
                        onPointerLeave={() => setShowOriginal(false)}
                        onPointerCancel={() => setShowOriginal(false)}
                        title="Hold to view Original (Before)"
                        aria-label="Hold to view Original"
                      >
                        ◐ Before
                      </button>
                      {photoFullscreen ? (
                        <button
                          type="button"
                          className="edit-fs-exit"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPhotoFullscreen(false);
                          }}
                          title="Exit Fullscreen (Tab or Esc)"
                        >
                          Exit Fullscreen · Tab
                        </button>
                      ) : null}
                    </>
                  ) : (
                    <div className="edit-grid-empty">
                      <span>No photos match this filter.</span>
                      {hasActiveFilter ? (
                        <button type="button" className="edit-chip is-active" onClick={resetAllFilters}>
                          Reset Filters
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>

                {visiblePhotos.length > 1 ? (
                  <div ref={filmstripRef} className="edit-filmstrip" role="listbox" aria-label="Loaded photos">
                    {visiblePhotos.map((p) => (
                      <FilmstripThumb
                        key={p.id}
                        id={p.id}
                        name={p.name}
                        thumbUrl={p.thumbUrl}
                        flag={p.flag}
                        edited={hasActiveEdits(p.settings)}
                        isActive={p.id === activePhoto?.id}
                        isSelected={selectedIds.has(p.id)}
                        onSelect={handleSingleThumbSelect}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </section>

          <aside className="edit-inspector" data-panel={inspectorHidden ? 'hidden' : 'open'}>
              <div className="edit-quick-actions">
                <button type="button" className="edit-btn edit-btn-ghost" onClick={handleCopySettings} title="Copy Settings (Ctrl+C)">
                  Copy
                </button>
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={!copiedSettings}
                  onClick={handlePasteSettings}
                  title="Paste Settings (Ctrl+V)"
                >
                  {selectedIds.size > 0 ? `Paste (${selectedIds.size})` : 'Paste'}
                </button>
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={!copiedSettings || smartPasting}
                  onClick={handleSmartPasteSettings}
                  title="Smart Paste: apply copied look + auto-match skin exposure (Ctrl+Shift+V)"
                >
                  {smartPasting
                    ? 'Matching…'
                    : selectedIds.size > 0
                      ? `Smart (${selectedIds.size})`
                      : 'Smart Paste'}
                </button>
                {photos.length > 1 ? (
                  <button
                    type="button"
                    className={`edit-btn edit-btn-ghost ${pasteAllConfirm ? 'is-confirm-warn' : ''}`}
                    disabled={!copiedSettings}
                    onClick={handlePasteAll}
                    title="Apply copied settings to ALL photos in this session"
                  >
                    {pasteAllConfirm ? `Confirm (${photos.length})?` : 'Paste All'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  onClick={handleExportXmp}
                  title="Export active settings as Lightroom .xmp preset"
                >
                  .XMP
                </button>
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={!hasActiveEdits(activeSettings) && selectedIds.size === 0}
                  onClick={handleResetPhoto}
                >
                  Reset
                </button>
              </div>

              <div className="edit-tabs" role="tablist">
                {[
                  {
                    id: 'light',
                    label: 'Light',
                    dirty: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].some((k) => Math.abs(Number(activeSettings[k] || 0)) > 0.0001)
                      || (Array.isArray(activeSettings.toneCurve) && activeSettings.toneCurve.length > 2),
                  },
                  {
                    id: 'color',
                    label: 'Color',
                    dirty: ['temp', 'tint', 'vibrance', 'saturation'].some((k) => Math.abs(Number(activeSettings[k] || 0)) > 0.0001)
                      || HSL_CHANNELS.some((ch) => {
                        const c = activeSettings.hsl?.[ch.key];
                        return c && (Math.abs(c.h || 0) > 0.0001 || Math.abs(c.s || 0) > 0.0001 || Math.abs(c.l || 0) > 0.0001);
                      }),
                  },
                  {
                    id: 'grading',
                    label: 'Grading',
                    dirty: isColorGradingActive(activeSettings.colorGrading),
                  },
                  {
                    id: 'effects',
                    label: 'Effects',
                    dirty: ['texture', 'clarity', 'dehaze', 'grain', 'straighten'].some((k) => Math.abs(Number(activeSettings[k] || 0)) > 0.0001),
                  },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === t.id}
                    className={`edit-tab ${activeTab === t.id ? 'is-active' : ''}`}
                    onClick={() => setActiveTab(t.id)}
                  >
                    {t.label}
                    {t.dirty ? <span className="edit-tab-dot" aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>

              <div className="edit-sliders-scroll">
                {activeTab === 'light' ? (
                  <div className="edit-slider-group">
                    <div className="edit-sec-head">
                      <button type="button" className="edit-sec-toggle" onClick={() => toggleSection('basic')} aria-expanded={openSections.basic}>
                        <span>{openSections.basic ? '▾' : '▸'} BASIC</span>
                      </button>
                      {['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].some((k) => Math.abs(Number(activeSettings[k] || 0)) > 0.0001) ? (
                        <button
                          type="button"
                          className="edit-sec-reset"
                          onClick={() => updateSettingsBatch({ exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 }, 'Basic reset')}
                          title="Reset Basic Light sliders"
                        >
                          ⟲
                        </button>
                      ) : null}
                    </div>
                    {openSections.basic ? (
                      <>
                        <LrSlider
                          label="Exposure"
                          value={activeSettings.exposure}
                          min={-4}
                          max={4}
                          step={0.05}
                          tapStep={0.1}
                          formatValue={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
                          onInput={(v) => previewSetting('exposure', v)}
                          onCommit={(v) => updateSetting('exposure', v)}
                        />
                        <LrSlider
                          label="Contrast"
                          value={activeSettings.contrast}
                          onInput={(v) => previewSetting('contrast', v)}
                          onCommit={(v) => updateSetting('contrast', v)}
                        />
                        <LrSlider
                          label="Highlights"
                          value={activeSettings.highlights}
                          onInput={(v) => previewSetting('highlights', v)}
                          onCommit={(v) => updateSetting('highlights', v)}
                        />
                        <LrSlider
                          label="Shadows"
                          value={activeSettings.shadows}
                          onInput={(v) => previewSetting('shadows', v)}
                          onCommit={(v) => updateSetting('shadows', v)}
                        />
                        <LrSlider
                          label="Whites"
                          value={activeSettings.whites}
                          onInput={(v) => previewSetting('whites', v)}
                          onCommit={(v) => updateSetting('whites', v)}
                        />
                        <LrSlider
                          label="Blacks"
                          value={activeSettings.blacks}
                          onInput={(v) => previewSetting('blacks', v)}
                          onCommit={(v) => updateSetting('blacks', v)}
                        />
                      </>
                    ) : null}
                    <ToneCurveEditor
                      points={activeSettings.toneCurve}
                      onInput={(pts) => previewSetting('toneCurve', pts)}
                      onCommit={(pts) => updateSetting('toneCurve', pts)}
                    />
                  </div>
                ) : null}

                {activeTab === 'color' ? (
                  <div className="edit-slider-group">
                    <div className="edit-wb-box">
                      <div className="edit-wb-head">
                        <span className="edit-wb-label">White Balance</span>
                        <div className="edit-wb-actions">
                          <button
                            type="button"
                            className="edit-wb-btn"
                            onClick={handleAutoWb}
                            disabled={viewMode !== 'single' || !activePhoto}
                            title="Auto White Balance"
                          >
                            Auto
                          </button>
                          <button
                            type="button"
                            className={`edit-wb-btn ${wbPickerActive ? 'is-active' : ''}`}
                            onClick={() => {
                              if (viewMode !== 'single') setViewMode('single');
                              setWbPickerActive((v) => !v);
                            }}
                            disabled={!activePhoto}
                            title="White Balance Eyedropper (W)"
                          >
                            ◎ Pick
                          </button>
                        </div>
                      </div>
                      <div className="edit-wb-presets" role="group" aria-label="White balance presets">
                        {WB_PRESETS.map((preset) => {
                          const isMatch =
                            Math.round(activeSettings.temp || 0) === preset.temp &&
                            Math.round(activeSettings.tint || 0) === preset.tint;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              className={`edit-wb-preset-btn ${isMatch ? 'is-active' : ''}`}
                              onClick={() => {
                                setWbPickerActive(false);
                                updateSettingsBatch({ temp: preset.temp, tint: preset.tint });
                              }}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <LrSlider
                      label="Temp"
                      value={activeSettings.temp}
                      trackGradient="linear-gradient(90deg, #3b82f6 0%, #64748b 50%, #f59e0b 100%)"
                      onInput={(v) => previewSetting('temp', v)}
                      onCommit={(v) => updateSetting('temp', v)}
                    />
                    <LrSlider
                      label="Tint"
                      value={activeSettings.tint}
                      trackGradient="linear-gradient(90deg, #22c55e 0%, #64748b 50%, #ec4899 100%)"
                      onInput={(v) => previewSetting('tint', v)}
                      onCommit={(v) => updateSetting('tint', v)}
                    />
                    <LrSlider
                      label="Vibrance"
                      value={activeSettings.vibrance}
                      onInput={(v) => previewSetting('vibrance', v)}
                      onCommit={(v) => updateSetting('vibrance', v)}
                    />
                    <LrSlider
                      label="Saturation"
                      value={activeSettings.saturation}
                      onInput={(v) => previewSetting('saturation', v)}
                      onCommit={(v) => updateSetting('saturation', v)}
                    />

                    <div className="edit-wb-box edit-skin-box">
                      <div className="edit-wb-head">
                        <span className="edit-wb-label">
                          Skin Match {skinRef ? `· ${skinRef.photoName}` : ''}
                        </span>
                        <div className="edit-wb-actions">
                          <button
                            type="button"
                            className="edit-wb-btn"
                            onClick={handleSetSkinRefAuto}
                            disabled={viewMode !== 'single' || !activePhoto}
                            title="Auto-detect skin tone from current photo as reference"
                          >
                            Set Ref
                          </button>
                          <button
                            type="button"
                            className={`edit-wb-btn ${skinPickerActive ? 'is-active' : ''}`}
                            onClick={() => {
                              if (viewMode !== 'single') setViewMode('single');
                              setWbPickerActive(false);
                              setSkinPickerActive((v) => !v);
                            }}
                            disabled={!activePhoto}
                            title="Tap directly on skin/face to set reference"
                          >
                            ◎ Tap Skin
                          </button>
                        </div>
                      </div>
                      <div className="edit-wb-presets" role="group" aria-label="Apply skin match">
                        <button
                          type="button"
                          className="edit-wb-preset-btn"
                          disabled={!skinRef || viewMode !== 'single' || !activePhoto}
                          onClick={() => handleApplySkinMatch('skin-only')}
                          title="Match only Skin Tone (Orange/Red HSL) — keeps decor & ambient WB untouched"
                        >
                          Skin Only
                        </button>
                        <button
                          type="button"
                          className="edit-wb-preset-btn"
                          disabled={!skinRef || viewMode !== 'single' || !activePhoto}
                          onClick={() => handleApplySkinMatch('hybrid')}
                          title="Match Skin Tone + gentle Exposure/WB ambient alignment"
                        >
                          Hybrid (Skin + Light)
                        </button>
                      </div>
                    </div>

                    <div className="edit-hsl-block">
                      <div className="edit-hsl-head">
                        <span>Color Mix (HSL)</span>
                        <span className="edit-hsl-active-name" style={{ color: activeChannelMeta.swatch }}>
                          {activeChannelMeta.label}
                        </span>
                      </div>
                      <div className="edit-hsl-swatches">
                        {HSL_CHANNELS.map((ch) => {
                          const cVal = activeSettings.hsl?.[ch.key];
                          const touched = cVal && (cVal.h !== 0 || cVal.s !== 0 || cVal.l !== 0);
                          return (
                            <button
                              key={ch.key}
                              type="button"
                              className={`edit-swatch ${activeHslChannel === ch.key ? 'is-active' : ''} ${touched ? 'is-touched' : ''}`}
                              style={{ '--swatch': ch.swatch }}
                              title={ch.label}
                              aria-label={ch.label}
                              onClick={() => setActiveHslChannel(ch.key)}
                            />
                          );
                        })}
                      </div>
                      <LrSlider
                        label={`${activeChannelMeta.label} Hue`}
                        value={activeHsl.h}
                        onInput={(v) => previewHslSetting(activeHslChannel, 'h', v)}
                        onCommit={(v) => updateHslSetting(activeHslChannel, 'h', v)}
                      />
                      <LrSlider
                        label={`${activeChannelMeta.label} Saturation`}
                        value={activeHsl.s}
                        onInput={(v) => previewHslSetting(activeHslChannel, 's', v)}
                        onCommit={(v) => updateHslSetting(activeHslChannel, 's', v)}
                      />
                      <LrSlider
                        label={`${activeChannelMeta.label} Luminance`}
                        value={activeHsl.l}
                        onInput={(v) => previewHslSetting(activeHslChannel, 'l', v)}
                        onCommit={(v) => updateHslSetting(activeHslChannel, 'l', v)}
                      />
                    </div>
                  </div>
                ) : null}

                {activeTab === 'grading' ? (() => {
                  const cg = normalizeColorGrading(activeSettings.colorGrading);
                  const zone = cg[activeCgZone] || { h: 0, s: 0, l: 0 };
                  const zoneMeta = COLOR_GRADING_ZONES.find((z) => z.key === activeCgZone) || COLOR_GRADING_ZONES[0];
                  const zoneDirty = zone.s > 0 || Math.abs(zone.l) > 0;
                  const anyCgDirty = isColorGradingActive(cg);
                  const hueGradient = 'linear-gradient(90deg, #ff3b30 0%, #ffcc00 17%, #34c759 33%, #00c7be 50%, #007aff 67%, #af52de 83%, #ff3b30 100%)';
                  const satGradient = `linear-gradient(90deg, #3a3a3c 0%, hsl(${zone.h}deg, 92%, 56%) 100%)`;

                  return (
                    <div className="edit-slider-group">
                      <div className="edit-sec-head">
                        <span className="edit-sec-toggle" style={{ cursor: 'default' }}>
                          <span>COLOR GRADING</span>
                        </span>
                        {anyCgDirty ? (
                          <button
                            type="button"
                            className="edit-sec-reset"
                            onClick={() => updateSettingsBatch({ colorGrading: createDefaultColorGrading() }, 'Color Grading reset')}
                            title="Reset all Color Grading zones"
                          >
                            ⟲
                          </button>
                        ) : null}
                      </div>

                      <div className="edit-cg-zones" role="tablist" aria-label="Color grading tonal zone">
                        {COLOR_GRADING_ZONES.map((z) => {
                          const zv = cg[z.key];
                          const isMod = zv.s > 0 || Math.abs(zv.l) > 0;
                          return (
                            <button
                              key={z.key}
                              type="button"
                              role="tab"
                              aria-selected={activeCgZone === z.key}
                              className={`edit-cg-zone-btn${activeCgZone === z.key ? ' is-active' : ''}`}
                              onClick={() => setActiveCgZone(z.key)}
                            >
                              <span>{z.label}</span>
                              {isMod ? (
                                <span
                                  className="edit-cg-zone-dot"
                                  style={{ backgroundColor: zv.s > 0 ? `hsl(${zv.h}deg, 85%, 60%)` : '#e5e5ea' }}
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>

                      <ColorGradingWheel
                        label={zoneMeta.label}
                        hue={zone.h}
                        sat={zone.s}
                        onInput={(next) => previewColorGradingZone(activeCgZone, next)}
                        onCommit={(next) => updateColorGradingZone(activeCgZone, next)}
                      />

                      <div className="edit-cg-zone-sliders">
                        <LrSlider
                          label={`${zoneMeta.label} Hue`}
                          value={zone.h}
                          min={0}
                          max={360}
                          step={1}
                          tapStep={10}
                          defaultValue={0}
                          formatValue={(v) => `${Math.round(v)}°`}
                          trackGradient={hueGradient}
                          onInput={(v) => previewColorGradingZone(activeCgZone, { h: v })}
                          onCommit={(v) => updateColorGradingZone(activeCgZone, { h: v })}
                        />
                        <LrSlider
                          label={`${zoneMeta.label} Sat`}
                          value={zone.s}
                          min={0}
                          max={100}
                          step={1}
                          tapStep={5}
                          defaultValue={0}
                          formatValue={(v) => `${Math.round(v)}`}
                          trackGradient={satGradient}
                          onInput={(v) => previewColorGradingZone(activeCgZone, { s: v })}
                          onCommit={(v) => updateColorGradingZone(activeCgZone, { s: v })}
                        />
                        <LrSlider
                          label={`${zoneMeta.label} Lum`}
                          value={zone.l}
                          min={-100}
                          max={100}
                          step={1}
                          tapStep={5}
                          defaultValue={0}
                          onInput={(v) => previewColorGradingZone(activeCgZone, { l: v })}
                          onCommit={(v) => updateColorGradingZone(activeCgZone, { l: v })}
                        />
                        {zoneDirty ? (
                          <button
                            type="button"
                            className="edit-wb-btn edit-cg-reset-zone"
                            onClick={() => updateColorGradingZone(activeCgZone, { h: 0, s: 0, l: 0 })}
                          >
                            Reset {zoneMeta.label}
                          </button>
                        ) : null}
                      </div>

                      <div className="edit-cg-globals">
                        <LrSlider
                          label="Blending"
                          value={cg.blending}
                          min={0}
                          max={100}
                          step={1}
                          tapStep={5}
                          defaultValue={50}
                          formatValue={(v) => `${Math.round(v)}`}
                          onInput={(v) => previewColorGradingGlobal('blending', v)}
                          onCommit={(v) => updateColorGradingGlobal('blending', v)}
                        />
                        <LrSlider
                          label="Balance"
                          value={cg.balance}
                          min={-100}
                          max={100}
                          step={1}
                          tapStep={5}
                          defaultValue={0}
                          onInput={(v) => previewColorGradingGlobal('balance', v)}
                          onCommit={(v) => updateColorGradingGlobal('balance', v)}
                        />
                      </div>
                    </div>
                  );
                })() : null}

                {activeTab === 'effects' ? (
                  <div className="edit-slider-group">
                    <div className="edit-sec-head">
                      <button type="button" className="edit-sec-toggle" onClick={() => toggleSection('presence')} aria-expanded={openSections.presence}>
                        <span>{openSections.presence ? '▾' : '▸'} PRESENCE</span>
                      </button>
                      {['texture', 'clarity', 'dehaze'].some((k) => Math.abs(Number(activeSettings[k] || 0)) > 0.0001) ? (
                        <button
                          type="button"
                          className="edit-sec-reset"
                          onClick={() => updateSettingsBatch({ texture: 0, clarity: 0, dehaze: 0 }, 'Presence reset')}
                          title="Reset Presence sliders"
                        >
                          ⟲
                        </button>
                      ) : null}
                    </div>
                    {openSections.presence ? (
                      <>
                        <LrSlider
                          label="Texture"
                          value={activeSettings.texture}
                          onInput={(v) => previewSetting('texture', v)}
                          onCommit={(v) => updateSetting('texture', v)}
                        />
                        <LrSlider
                          label="Clarity"
                          value={activeSettings.clarity}
                          onInput={(v) => previewSetting('clarity', v)}
                          onCommit={(v) => updateSetting('clarity', v)}
                        />
                        <LrSlider
                          label="Dehaze"
                          value={activeSettings.dehaze}
                          onInput={(v) => previewSetting('dehaze', v)}
                          onCommit={(v) => updateSetting('dehaze', v)}
                        />
                      </>
                    ) : null}
                    <div className="edit-sec-head">
                      <button type="button" className="edit-sec-toggle" onClick={() => toggleSection('grain')} aria-expanded={openSections.grain}>
                        <span>{openSections.grain ? '▾' : '▸'} GRAIN</span>
                      </button>
                      {(Number(activeSettings.grain || 0) > 0 || Number(activeSettings.grainSize ?? 25) !== 25 || Number(activeSettings.grainRoughness ?? 50) !== 50) ? (
                        <button
                          type="button"
                          className="edit-sec-reset"
                          onClick={() => updateSettingsBatch({ grain: 0, grainSize: 25, grainRoughness: 50 }, 'Grain reset')}
                          title="Reset Grain sliders"
                        >
                          ⟲
                        </button>
                      ) : null}
                    </div>
                    {openSections.grain ? (
                      <>
                        <LrSlider
                          label="Amount"
                          value={activeSettings.grain ?? 0}
                          min={0}
                          max={100}
                          defaultValue={0}
                          formatValue={(v) => `${Math.round(v)}`}
                          onInput={(v) => previewSetting('grain', v)}
                          onCommit={(v) => updateSetting('grain', v)}
                        />
                        <LrSlider
                          label="Size"
                          value={activeSettings.grainSize ?? 25}
                          min={0}
                          max={100}
                          defaultValue={25}
                          formatValue={(v) => `${Math.round(v)}`}
                          onInput={(v) => previewSetting('grainSize', v)}
                          onCommit={(v) => updateSetting('grainSize', v)}
                        />
                        <LrSlider
                          label="Roughness"
                          value={activeSettings.grainRoughness ?? 50}
                          min={0}
                          max={100}
                          defaultValue={50}
                          formatValue={(v) => `${Math.round(v)}`}
                          onInput={(v) => previewSetting('grainRoughness', v)}
                          onCommit={(v) => updateSetting('grainRoughness', v)}
                        />
                      </>
                    ) : null}
                    <div className="edit-wb-box edit-skin-box">
                      <div className="edit-wb-row">
                        <span className="edit-wb-label">Straighten</span>
                        <div className="edit-wb-actions">
                          <button
                            type="button"
                            className="edit-wb-btn"
                            disabled={!activePhoto}
                            onClick={() => updateSetting(
                              'straighten',
                              Math.round(Math.max(-15, (Number(activeSettings.straighten) || 0) - 0.1) * 10) / 10,
                            )}
                            title="Tilt left 0.1°"
                          >
                            −0.1°
                          </button>
                          <button
                            type="button"
                            className="edit-wb-btn"
                            disabled={!activePhoto}
                            onClick={() => updateSetting(
                              'straighten',
                              Math.round(Math.min(15, (Number(activeSettings.straighten) || 0) + 0.1) * 10) / 10,
                            )}
                            title="Tilt right 0.1°"
                          >
                            +0.1°
                          </button>
                          <button
                            type="button"
                            className="edit-wb-btn"
                            disabled={!activePhoto || viewMode !== 'single'}
                            onClick={handleAutoStraighten}
                            title="Auto-detect horizon or vertical lines"
                          >
                            Auto
                          </button>
                          {Math.abs(Number(activeSettings.straighten || 0)) > 0.001 ? (
                            <button
                              type="button"
                              className="edit-wb-btn"
                              onClick={() => updateSetting('straighten', 0)}
                              title="Reset straighten angle to 0.0°"
                            >
                              0°
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <LrSlider
                        label="Angle"
                        value={Number(activeSettings.straighten || 0)}
                        min={-15}
                        max={15}
                        step={0.1}
                        tapStep={0.1}
                        formatValue={(v) => `${v > 0 ? '+' : ''}${Number(v || 0).toFixed(1)}°`}
                        onInput={(v) => previewSetting('straighten', v)}
                        onCommit={(v) => updateSetting('straighten', v)}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
          </aside>
        </div>
      )}

      {exportOpen ? (() => {
        const targetCount = exportTargetPhotos.length;
        const bypassedCount = exportTargetPhotos.reduce((acc, p) => (
          acc + (shouldBypassWebGLRender({
            hasEdits: hasActiveEdits(p.settings),
            format: exportFormat,
            maxEdge: exportMaxEdge,
            quality: exportQuality,
            hasSource: true,
          }) ? 1 : 0)
        ), 0);
        const renderedCount = Math.max(0, targetCount - bypassedCount);
        const isFastMode = exportFormat === 'webp';
        const chunkLimit = isFastMode ? EXPORT_LIGHTWEIGHT_CHUNK_SIZE : EXPORT_CHUNK_SIZE;
        const estZipParts = Math.max(1, Math.ceil(targetCount / chunkLimit));
        const previewExt = isFastMode ? 'jpg' : 'jpg';
        const sampleFirst = targetCount > 0
          ? formatSequentialExportName({
              useSequential: useSequentialRename,
              prefix: renamePrefix,
              startNumber: renameStart,
              padLength: renamePad,
              index: 0,
              originalName: exportTargetPhotos[0].name,
              extension: previewExt,
            })
          : '';
        const sampleLast = targetCount > 1
          ? formatSequentialExportName({
              useSequential: useSequentialRename,
              prefix: renamePrefix,
              startNumber: renameStart,
              padLength: renamePad,
              index: targetCount - 1,
              originalName: exportTargetPhotos[targetCount - 1].name,
              extension: previewExt,
            })
          : '';
        const zipBasePreview = sanitizeExportZipBase(activeSession?.title) || 'StarShots';
        const outputLabel = exportDestination === 'drive' && activeSession?.title
          ? `@starshots.id / ${activeSession.title}`
          : targetCount <= 1
            ? (sampleFirst || 'photo.jpg')
            : estZipParts > 1
              ? `${zipBasePreview} - ${isFastMode ? 'AI-1600' : 'JPEG'} (Part 1 of ${estZipParts}).zip`
              : `${zipBasePreview} - ${isFastMode ? 'AI-1600' : 'JPEG'} (${targetCount} photos).zip`;

        return (
          <div className="edit-modal-backdrop" role="dialog" aria-modal="true" aria-label="Export Photos" onClick={() => setExportOpen(false)}>
            <div className="edit-modal edit-export-modal" onClick={(e) => e.stopPropagation()}>
              <div className="edit-modal-head">
                <div>
                  <h2>Export Photos</h2>
                  {activeSession?.title ? (
                    <p className="edit-export-subline">{activeSession.title}</p>
                  ) : null}
                </div>
                <button type="button" className="edit-icon-btn" onClick={() => setExportOpen(false)} aria-label="Close">×</button>
              </div>
              <div className="edit-modal-body">
                {activeSession?.title ? (
                  <div className="edit-field">
                    <label>Destination</label>
                    <div className="edit-export-seg" role="group" aria-label="Export destination">
                      <button
                        type="button"
                        className={`edit-export-seg-btn${exportDestination === 'drive' ? ' is-active' : ''}`}
                        onClick={() => setExportDestination('drive')}
                      >
                        ☁ Google Drive
                      </button>
                      <button
                        type="button"
                        className={`edit-export-seg-btn${exportDestination === 'zip' ? ' is-active' : ''}`}
                        onClick={() => setExportDestination('zip')}
                      >
                        ↓ Download ZIP
                      </button>
                    </div>
                    <p className="edit-export-caption">
                      {exportDestination === 'drive'
                        ? `Uploads directly to "@starshots.id / ${activeSession.title}" (0 MB device storage; auto-creates folder).`
                        : estZipParts === 1
                          ? `Packs all ${targetCount} photos into 1 clean ZIP file (up to ${chunkLimit}/ZIP).`
                          : `Splits into ${estZipParts} ZIP parts (${chunkLimit}/part) with 1-tap Download buttons.`}
                    </p>
                  </div>
                ) : null}

                <div className="edit-field">
                  <label>Photos</label>
                  <div className="edit-scope-row">
                    <button
                      type="button"
                      className={`edit-chip ${exportScope === 'active' ? 'is-active' : ''}`}
                      onClick={() => setExportScope('active')}
                    >
                      Active (1)
                    </button>
                    <button
                      type="button"
                      className={`edit-chip ${exportScope === 'picked' ? 'is-active' : ''}`}
                      disabled={counts.picked === 0}
                      onClick={() => setExportScope('picked')}
                    >
                      Picked ({counts.picked})
                    </button>
                    <button
                      type="button"
                      className={`edit-chip ${exportScope === 'selected' ? 'is-active' : ''}`}
                      disabled={selectedIds.size === 0}
                      onClick={() => setExportScope('selected')}
                    >
                      Selected ({selectedIds.size})
                    </button>
                    <button
                      type="button"
                      className={`edit-chip ${exportScope === 'all' ? 'is-active' : ''}`}
                      onClick={() => setExportScope('all')}
                    >
                      All ({photos.length})
                    </button>
                  </div>
                </div>

                <div className="edit-field">
                  <label>Export Mode</label>
                  <div className="edit-export-modes">
                    <button
                      type="button"
                      className={`edit-export-mode-card${exportFormat === 'jpeg' ? ' is-active' : ''}`}
                      onClick={() => {
                        setExportFormat('jpeg');
                        setExportMaxEdge(0);
                        setExportQuality(0.8);
                      }}
                    >
                      <div className="edit-export-mode-top">
                        <strong>Client Delivery</strong>
                        <span className="edit-export-tag">JPEG · Original</span>
                      </div>
                      <span>Full 26 MP resolution with sliders &amp; quality control.</span>
                    </button>
                    <button
                      type="button"
                      className={`edit-export-mode-card${exportFormat === 'webp' ? ' is-active' : ''}`}
                      onClick={() => {
                        setExportFormat('webp');
                        setExportMaxEdge(1600);
                        setExportQuality(0.8);
                      }}
                    >
                      <div className="edit-export-mode-top">
                        <strong>AI / Fast Pack</strong>
                        <span className="edit-export-tag is-fast">=s1600</span>
                      </div>
                      <span>Instant 6× parallel pass-through for AI &amp; quick previews.</span>
                    </button>
                  </div>
                </div>

                {exportFormat === 'jpeg' ? (
                  <div className="edit-export-options-card">
                    <div className="edit-export-opt-head">
                      <label>JPEG Quality</label>
                      <span>
                        {exportQuality >= 0.9
                          ? 'Original 26 MP · archive / lossless bypass'
                          : exportQuality === 0.8
                            ? 'Original 26 MP · ~3–5 MB/photo (Recommended)'
                            : 'Original 26 MP · smaller file size'}
                      </span>
                    </div>
                    <div className="edit-export-qual-grid">
                      {[0.7, 0.8, 0.9, 1.0].map((val) => (
                        <button
                          key={val}
                          type="button"
                          className={`edit-chip ${exportQuality === val ? 'is-active' : ''}`}
                          onClick={() => setExportQuality(val)}
                        >
                          {Math.round(val * 100)}%
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {exportFormat === 'jpeg' && missingLocalOriginals.length > 0 ? (
                  <div className="edit-relink-box is-warn">
                    <strong>
                      Missing {missingLocalOriginals.length} of {targetCount} local original{' '}
                      {missingLocalOriginals.length === 1 ? 'JPEG' : 'JPEGs'}
                    </strong>
                    <span>
                      Select your original JPEG folder on MatePad to relink (rejected/unselected photos are ignored).
                    </span>
                    <div className="edit-relink-missing-list">
                      {missingLocalOriginals.slice(0, 5).map((m) => m.name).join(', ')}
                      {missingLocalOriginals.length > 5 ? ` +${missingLocalOriginals.length - 5} more` : ''}
                    </div>
                    <div className="edit-relink-actions">
                      <button
                        type="button"
                        className="edit-btn edit-btn-soft"
                        onClick={() => relinkFolderInputRef.current?.click()}
                      >
                        Relink Original Folder
                      </button>
                      <button
                        type="button"
                        className="edit-btn edit-btn-ghost"
                        onClick={() => relinkFilesInputRef.current?.click()}
                      >
                        Relink Files
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="edit-export-rename-card">
                  <label className="edit-export-rename-head">
                    <span className="edit-export-rename-left">
                      <input
                        type="checkbox"
                        checked={useSequentialRename}
                        onChange={(e) => setUseSequentialRename(e.target.checked)}
                      />
                      <span>Sequential Rename</span>
                    </span>
                    {sampleFirst ? (
                      <code className="edit-export-rename-inline">
                        {sampleFirst}{sampleLast ? ` → ${sampleLast}` : ''}
                      </code>
                    ) : null}
                  </label>
                  {useSequentialRename ? (
                    <div className="edit-rename-grid">
                      <div>
                        <span className="edit-mini-label">Prefix</span>
                        <input
                          type="text"
                          className="edit-input"
                          value={renamePrefix}
                          onChange={(e) => setRenamePrefix(e.target.value)}
                          placeholder="LYR-"
                        />
                      </div>
                      <div>
                        <span className="edit-mini-label">Start #</span>
                        <input
                          type="number"
                          className="edit-input"
                          min={0}
                          value={renameStart}
                          onChange={(e) => setRenameStart(Number(e.target.value) || 0)}
                        />
                      </div>
                      <div>
                        <span className="edit-mini-label">Digits</span>
                        <input
                          type="number"
                          className="edit-input"
                          min={1}
                          max={6}
                          value={renamePad}
                          onChange={(e) => setRenamePad(Math.min(6, Math.max(1, Number(e.target.value) || 3)))}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="edit-export-summary">
                  <strong>
                    {isFastMode
                      ? `Fast =s1600 · ${bypassedCount}/${targetCount} zero-convert`
                      : `Original 26 MP · ${Math.round(exportQuality * 100)}% JPEG · 3-slot prefetch`}
                  </strong>
                  <span>
                    {renderedCount} WebGL rendered · {bypassedCount} bypassed · Output: {outputLabel}
                  </span>
                </div>
              </div>
              <div className="edit-modal-foot">
                <button type="button" className="edit-btn edit-btn-ghost" onClick={() => setExportOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="edit-btn edit-export-primary-cta"
                  disabled={!targetCount || (exportFormat === 'jpeg' && missingLocalOriginals.length > 0)}
                  onClick={handleRunExport}
                >
                  {exportDestination === 'drive' && activeSession?.title
                    ? `Upload ${targetCount} ${isFastMode ? 'Photos' : 'JPEG'} to Drive`
                    : targetCount > 1
                      ? `Export ${targetCount} ${isFastMode ? 'Photos' : 'JPEG'} (ZIP)`
                      : `Export 1 ${isFastMode ? 'Photo' : 'JPEG'}`}
                </button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {actionHud ? (
        <div key={actionHud.id} className="edit-action-hud" role="status" aria-live="polite">
          {actionHud.kind === 'rating' ? (
            <div className="edit-hud-rating">
              <div className="edit-hud-stars" aria-label={`Rated ${actionHud.value} of 5 stars`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <span
                    key={n}
                    className={`edit-hud-star ${n <= actionHud.value ? 'is-filled' : 'is-dim'}`}
                  >
                    ★
                  </span>
                ))}
              </div>
              {actionHud.value === 0 ? <span className="edit-hud-sub">Cleared</span> : null}
            </div>
          ) : (
            <div className={`edit-hud-flag is-${actionHud.value}`}>
              <span className="edit-hud-flag-icon" aria-hidden="true">
                {actionHud.value === 'picked' ? '⚑' : actionHud.value === 'rejected' ? '✕' : '⚐'}
              </span>
              <span className="edit-hud-flag-label">
                {actionHud.value === 'picked' ? 'Picked' : actionHud.value === 'rejected' ? 'Rejected' : 'Unflagged'}
              </span>
            </div>
          )}
        </div>
      ) : null}
      {driveModalMode && activeSession ? (
        <EditDriveModal
          mode={driveModalMode}
          session={activeSession}
          driveLinkedCount={driveLinkedCount}
          onClose={() => setDriveModalMode(null)}
          onImported={(data, folder) => {
            showToast(
              `Imported ${data.importedCount} photos from Drive "${folder?.name || 'folder'}"${data.skippedCount ? ` (${data.skippedCount} skipped)` : ''}`,
            );
            openCloudSession(activeSession.id);
          }}
          onRenamed={(data) => {
            showToast(`Drive batch rename: ${data.renamed} renamed, ${data.movedRejected} moved to _Rejected/`);
            openCloudSession(activeSession.id);
          }}
        />
      ) : null}
      {toast ? <div className="edit-toast">{toast}</div> : null}
    </div>
  );
}
