import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HSL_CHANNELS,
  WebGLPhotoRenderer,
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
  parseXmpToEditSettings,
} from '../../utils/xmpPreset.js';
import {
  buildZipArchive,
  cleanCullFilename,
  formatBytes,
  processCullUploadFile,
} from '../../utils/cullMedia.js';
import { notifyDbRefresh } from '../../utils/dbSync.js';
import { LrSlider } from './LrSlider.jsx';

const EXPORT_CHUNK_SIZE = 50;
const UPLOAD_CONCURRENCY = 2;
const EDIT_SAVE_DEBOUNCE_MS = 550;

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

function writeSessionIdToUrl(sessionId) {
  try {
    const url = new URL(window.location.href);
    for (const key of [
      'session', 'eventKey', 'deliveryId', 'invoiceId', 'clientId',
      'bookingSessionId', 'title', 'clientName', 'clientTitle', 'contact', 'eventDate',
    ]) {
      url.searchParams.delete(key);
    }
    if (sessionId) url.searchParams.set('session', sessionId);
    window.history.replaceState({}, '', url.toString());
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
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'

  // Editor state
  const [photos, setPhotos] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [viewMode, setViewMode] = useState('single'); // 'single' | 'grid'
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'picked' | 'rejected' | 'edited'
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [activeTab, setActiveTab] = useState('light'); // 'light' | 'color' | 'effects'
  const [activeHslChannel, setActiveHslChannel] = useState('orange');
  const [showOriginal, setShowOriginal] = useState(false);
  const [copiedSettings, setCopiedSettings] = useState(null);
  const [loadProgress, setLoadProgress] = useState(null); // { done, total, skipped, label }
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState('all'); // 'active' | 'picked' | 'selected' | 'all'
  const [useSequentialRename, setUseSequentialRename] = useState(false);
  const [renamePrefix, setRenamePrefix] = useState('LYR-');
  const [renameStart, setRenameStart] = useState(1);
  const [renamePad, setRenamePad] = useState(3);
  const [exportFormat, setExportFormat] = useState('jpeg'); // 'jpeg' | 'webp'
  const [exportMaxEdge, setExportMaxEdge] = useState(0); // 0 = Original, 1200, 1600, 2048
  const [exportQuality, setExportQuality] = useState(0.9);
  const [exportState, setExportState] = useState(null); // { done, total, part }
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
  const saveTimersRef = useRef(new Map());
  const localFilesRef = useRef(new Map());
  const photosRef = useRef([]);
  photosRef.current = photos;
  const activeSessionRef = useRef(null);
  activeSessionRef.current = activeSession;

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 3000);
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
      return { sessions: nextSessions, readyEvents: nextReady, events: nextEvents, unauthorized: false };
    } catch (err) {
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
    setWorkspaceMode('cloud');
    writeSessionIdToUrl(cleanId);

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
      const mapped = (Array.isArray(data.photos) ? data.photos : []).map(mapCloudPhotoToState);
      setActiveSession(data.session || { id: cleanId, title: 'Event Session' });
      setPhotos(mapped);
      setActiveId(mapped[0]?.id || null);
      setSelectedIds(new Set());
      setFilterMode('all');
      setViewMode('single');
      setSyncStatus('saved');
      if (mapped.length > 0) {
        setRenamePrefix(guessRenamePrefix(mapped[0].name));
      }
      if (data.editMigrationMissing) {
        setError('Cloud edit_settings column is not migrated yet. Edits will stay local until migration runs.');
      }
    } catch (err) {
      setError(err?.message || 'Could not open cloud session.');
      setWorkspaceMode('home');
      writeSessionIdToUrl('');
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

  // Initial load: handle deep-links from /db (?session=... or ?eventKey=...&title=...) or load Home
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

  const handleBackToSessions = () => {
    uploadAbortRef.current = true;
    for (const timer of saveTimersRef.current.values()) clearTimeout(timer);
    saveTimersRef.current.clear();
    revokeLocalObjectUrls(photosRef.current);
    setActiveSession(null);
    setPhotos([]);
    setActiveId(null);
    setSelectedIds(new Set());
    setLoadProgress(null);
    setSyncStatus('idle');
    setWorkspaceMode('home');
    writeSessionIdToUrl('');
    loadSessionsList();
  };

  const handleStartQuickLocal = () => {
    revokeLocalObjectUrls(photosRef.current);
    setActiveSession(null);
    setPhotos([]);
    setActiveId(null);
    setSelectedIds(new Set());
    setSyncStatus('idle');
    setWorkspaceMode('local');
    writeSessionIdToUrl('');
  };

  // Cloud persistence helpers
  const persistSinglePhotoCloud = useCallback(async (photoId, payload) => {
    const session = activeSessionRef.current;
    if (!session?.id || !photoId) return;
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
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSyncStatus('saved');
      if (payload.status !== undefined) notifyDbRefresh('edit-flag');
    } catch (err) {
      setSyncStatus('error');
      setError(`Cloud save failed: ${err?.message || 'Network error'}`);
    }
  }, []);

  const persistBatchPhotosCloud = useCallback(async (photoIds, payload) => {
    const session = activeSessionRef.current;
    const ids = Array.from(photoIds || []).filter(Boolean);
    if (!session?.id || !ids.length) return;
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
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      }
      setSyncStatus('saved');
      if (payload.status !== undefined) notifyDbRefresh('edit-flag');
    } catch (err) {
      setSyncStatus('error');
      setError(`Cloud batch save failed: ${err?.message || 'Network error'}`);
    }
  }, []);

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

  const visiblePhotos = useMemo(() => {
    if (filterMode === 'picked') return photos.filter((p) => p.flag === 'picked');
    if (filterMode === 'rejected') return photos.filter((p) => p.flag === 'rejected');
    if (filterMode === 'edited') return photos.filter((p) => hasActiveEdits(p.settings));
    return photos;
  }, [photos, filterMode]);

  const activePhoto = useMemo(
    () => visiblePhotos.find((p) => p.id === activeId) || visiblePhotos[0] || photos[0] || null,
    [visiblePhotos, photos, activeId],
  );

  useEffect(() => {
    if (visiblePhotos.length && !visiblePhotos.some((p) => p.id === activeId)) {
      setActiveId(visiblePhotos[0].id);
    }
  }, [visiblePhotos, activeId]);

  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto || !filmstripRef.current) return;
    const activeBtn = filmstripRef.current.querySelector(`[data-photo-id="${activePhoto.id}"]`);
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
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

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled || !canvasRef.current) return;
      try {
        if (!rendererRef.current) {
          rendererRef.current = new WebGLPhotoRenderer(canvasRef.current);
        }
        rendererRef.current.setImage(img);
        rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
      } catch (err) {
        setError(err?.message || 'WebGL initialization failed.');
      }
    };
    img.onerror = () => {
      if (!cancelled) setError(`Could not load preview for ${activePhoto.name}.`);
    };
    img.src = activePhoto.proxyUrl;

    return () => {
      cancelled = true;
    };
  }, [activePhoto?.id, activePhoto?.proxyUrl, viewMode]);

  useEffect(() => {
    if (viewMode !== 'single' || !activePhoto || !rendererRef.current) return;
    rendererRef.current.render(showOriginal ? createDefaultEditSettings() : activePhoto.settings);
  }, [activePhoto?.settings, showOriginal, viewMode]);

  useEffect(() => {
    if ((viewMode === 'grid' || workspaceMode === 'home') && rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
  }, [viewMode, workspaceMode]);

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

    // Cloud Session Upload mode (incremental & duplicate-safe for 500+ photo batches)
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

    // Quick Local (RAM-only) mode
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

  const updateSetting = useCallback((key, value) => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    let nextSettings = null;
    setPhotos((prev) => prev.map((p) => {
      if (p.id !== targetId) return p;
      nextSettings = { ...p.settings, [key]: value };
      return { ...p, settings: nextSettings };
    }));
    if (nextSettings) scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, scheduleCloudEditSave]);

  const updateHslSetting = useCallback((channelKey, prop, value) => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    let nextSettings = null;
    setPhotos((prev) => prev.map((p) => {
      if (p.id !== targetId) return p;
      nextSettings = {
        ...p.settings,
        hsl: {
          ...p.settings.hsl,
          [channelKey]: {
            ...p.settings.hsl[channelKey],
            [prop]: value,
          },
        },
      };
      return { ...p, settings: nextSettings };
    }));
    if (nextSettings) scheduleCloudEditSave(targetId, nextSettings);
  }, [activePhoto, scheduleCloudEditSave]);

  const applyFlag = useCallback((flag) => {
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, flag } : p)));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { status: flag });
    } else {
      persistBatchPhotosCloud(targets, { status: flag });
    }
    const label = flag === 'picked' ? 'Picked' : flag === 'rejected' ? 'Rejected' : 'Unflagged';
    showToast(targets.size > 1 ? `${label} ${targets.size} photos` : label);
  }, [getTargetIds, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const applyRating = useCallback((rating) => {
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (targets.has(p.id) ? { ...p, rating } : p)));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { rating });
    } else {
      persistBatchPhotosCloud(targets, { rating });
    }
    showToast(rating > 0 ? `Rated ${rating}★${targets.size > 1 ? ` (${targets.size} photos)` : ''}` : 'Cleared rating');
  }, [getTargetIds, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handleResetPhoto = useCallback(() => {
    const targets = getTargetIds();
    if (!targets.size) return;
    const resetSettings = createDefaultEditSettings();
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: createDefaultEditSettings() } : p
    )));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { editSettings: resetSettings });
    } else {
      persistBatchPhotosCloud(targets, { editSettings: resetSettings });
    }
    showToast(targets.size > 1 ? `Reset ${targets.size} photos` : 'Reset photo adjustments');
  }, [getTargetIds, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handleCopySettings = useCallback(() => {
    if (!activePhoto) return;
    setCopiedSettings(cloneEditSettings(activePhoto.settings));
    showToast(`Copied settings from ${stripFileExtension(activePhoto.name)}`);
  }, [activePhoto, showToast]);

  const handlePasteSettings = useCallback(() => {
    if (!copiedSettings) return;
    const targets = getTargetIds();
    if (!targets.size) return;
    setPhotos((prev) => prev.map((p) => (
      targets.has(p.id) ? { ...p, settings: cloneEditSettings(copiedSettings) } : p
    )));
    if (targets.size === 1) {
      persistSinglePhotoCloud(Array.from(targets)[0], { editSettings: copiedSettings });
    } else {
      persistBatchPhotosCloud(targets, { editSettings: copiedSettings });
    }
    showToast(targets.size > 1 ? `Pasted settings to ${targets.size} selected photos` : 'Pasted settings');
  }, [copiedSettings, getTargetIds, persistSinglePhotoCloud, persistBatchPhotosCloud, showToast]);

  const handlePasteAll = useCallback(() => {
    if (!copiedSettings || !photos.length) return;
    const allIds = photos.map((p) => p.id);
    setPhotos((prev) => prev.map((p) => ({ ...p, settings: cloneEditSettings(copiedSettings) })));
    persistBatchPhotosCloud(allIds, { editSettings: copiedSettings });
    showToast(`Applied settings to all ${photos.length} photos`);
  }, [copiedSettings, photos, persistBatchPhotosCloud, showToast]);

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

  useEffect(() => {
    const onKeyDown = (e) => {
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
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopySettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePasteSettings();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIds(new Set(visiblePhotos.map((p) => p.id)));
        showToast(`Selected all ${visiblePhotos.length} visible photos`);
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPhoto(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPhoto(-1);
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'single' ? 'grid' : 'single'));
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
      } else if (e.key === 'Escape' && selectedIds.size > 0) {
        setSelectedIds(new Set());
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    workspaceMode,
    exportOpen,
    newSessionOpen,
    deleteTarget,
    handleCopySettings,
    handlePasteSettings,
    stepPhoto,
    applyFlag,
    applyRating,
    visiblePhotos,
    selectedIds.size,
    showToast,
  ]);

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

      const parsedByBase = new Map();
      for (const entry of xmpEntries) {
        parsedByBase.set(stripFileExtension(entry.name).toLowerCase(), parseXmpToEditSettings(entry.text));
      }

      const updatesToSync = [];
      setPhotos((prev) => prev.map((p) => {
        const key = stripFileExtension(p.name).toLowerCase();
        const hit = parsedByBase.get(key);
        if (!hit) return p;
        const nextSettings = cloneEditSettings(hit.settings);
        const nextRating = hit.rating !== null ? hit.rating : p.rating;
        updatesToSync.push({
          id: p.id,
          editSettings: nextSettings,
          rating: hit.rating !== null ? hit.rating : undefined,
        });
        return {
          ...p,
          settings: nextSettings,
          rating: nextRating,
        };
      }));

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
    const blob = new Blob([xml], { type: 'application/rdf+xml;charset=utf-8' });
    triggerDownload(blob, `${base}.xmp`);
    showToast(`Exported ${base}.xmp`);
  };

  const openExportDialog = () => {
    if (!photos.length) return;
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

  const missingLocalOriginals = useMemo(() => {
    void relinkVersion;
    if (exportFormat !== 'jpeg') return [];
    const missing = [];
    for (const p of exportTargetPhotos) {
      if (!findLinkedLocalFile(p)) missing.push(p);
    }
    return missing;
  }, [exportFormat, exportTargetPhotos, findLinkedLocalFile, relinkVersion]);

  const resolveSourceBlobForExport = async (item, format) => {
    const localFile = findLinkedLocalFile(item);
    if (format === 'jpeg') {
      if (!localFile) {
        throw new Error(`Original file "${item.name}" is not linked. Please relink your original folder first.`);
      }
      return localFile;
    }
    if (localFile) return localFile;
    if (!item.proxyUrl) throw new Error(`Cloud preview unavailable for "${item.name}".`);
    const res = await fetch(item.proxyUrl, { credentials: 'include' });
    if (!res.ok) throw new Error(`Could not fetch cloud preview for ${item.name} (HTTP ${res.status}).`);
    return res.blob();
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
    const totalParts = Math.ceil(total / EXPORT_CHUNK_SIZE);
    let done = 0;

    try {
      for (let part = 0; part < totalParts; part += 1) {
        const slice = list.slice(part * EXPORT_CHUNK_SIZE, (part + 1) * EXPORT_CHUNK_SIZE);
        const entries = [];
        for (const item of slice) {
          setExportState({ done, total, part: part + 1 });
          const sourceBlob = await resolveSourceBlobForExport(item, exportFormat);
          const blob = await renderEditedImageBlob(sourceBlob, item.settings, {
            format: exportFormat,
            quality: exportQuality,
            maxEdge: exportMaxEdge,
          });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const outName = formatSequentialExportName({
            useSequential: useSequentialRename,
            prefix: renamePrefix,
            startNumber: renameStart,
            padLength: renamePad,
            index: done,
            originalName: item.name,
            extension: ext,
          });
          entries.push({ name: outName, content: bytes });
          done += 1;
          setExportState({ done, total, part: part + 1 });
        }
        const zipBytes = buildZipArchive(entries);
        const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
        const suffix = exportFormat === 'webp' ? 'WebP' : 'JPEG';
        const zipName = totalParts > 1
          ? `StarShots-${suffix}-Part${part + 1}of${totalParts}.zip`
          : `StarShots-${suffix}-${total}photos.zip`;
        triggerDownload(zipBlob, zipName);
        if (part < totalParts - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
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
                              <span className="edit-session-title">{s.title || 'Untitled Event'}</span>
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

                {readyEvents.length > 0 ? (
                  <section className="edit-home-section">
                    <div className="edit-section-head">
                      <h2>Ready from /db ({readyEvents.length})</h2>
                      <span className="edit-section-sub">Bookings without an edit folder yet — click Start Edits to begin</span>
                    </div>
                    <div className="edit-ready-grid">
                      {readyEvents.slice(0, 12).map((ev) => {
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
                    <label htmlFor="edit-db-event-select">Select Event from /db</label>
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

  // Editor Workspace View (Cloud Session or Quick Local)
  return (
    <div className="edit-app">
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
                <span className={`edit-sync-pill is-${syncStatus}`}>
                  {syncStatus === 'saving'
                    ? 'Saving…'
                    : syncStatus === 'error'
                      ? 'Sync Error'
                      : 'Cloud Synced'}
                </span>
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
              <button
                type="button"
                className="edit-btn edit-btn-ghost"
                onClick={() => fileInputRef.current?.click()}
                disabled={Boolean(exportState)}
              >
                + Photos
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-ghost edit-hide-sm"
                onClick={() => folderInputRef.current?.click()}
                disabled={Boolean(exportState)}
              >
                + Folder
              </button>
            </>
          )}
          {photos.length > 0 ? (
            <>
              <button
                type="button"
                className="edit-btn edit-btn-ghost edit-hide-sm"
                onClick={() => xmpInputRef.current?.click()}
                disabled={Boolean(exportState)}
                title="Import 1 .xmp preset, multiple .xmp sidecars, or a .zip of .xmp files"
              >
                Import XMP / ZIP
              </button>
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
                ? 'Select JPEG photos (in batches of 100–200 or the whole folder). Lightweight WebP previews upload to Cloud R2 (~150 KB each), duplicates auto-skip on future imports, and every edit auto-saves to Supabase.'
                : 'Load local JPEG files from your MatePad for instant RAM-only WebGL editing (not saved to Cloud).'}
            </p>
            <div className="edit-empty-actions">
              <button type="button" className="edit-btn edit-btn-primary" onClick={() => fileInputRef.current?.click()}>
                Select JPEG Photos
              </button>
              <button type="button" className="edit-btn edit-btn-soft" onClick={() => folderInputRef.current?.click()}>
                Select Folder
              </button>
            </div>
            <p className="edit-empty-tip">
              Shortcuts: ←/→ navigate · P Pick · X Reject · G Grid · Ctrl+C / Ctrl+V Copy-Paste · Tap right/left of slider = +5 / −5
            </p>
          </div>
        </main>
      ) : (
        <div className="edit-workspace">
          <section className="edit-stage-col">
            <div className="edit-subbar">
              <div className="edit-subbar-group">
                <button
                  type="button"
                  className={`edit-chip ${viewMode === 'single' ? 'is-active' : ''}`}
                  onClick={() => setViewMode('single')}
                >
                  Single
                </button>
                <button
                  type="button"
                  className={`edit-chip ${viewMode === 'grid' ? 'is-active' : ''}`}
                  onClick={() => setViewMode('grid')}
                >
                  Grid
                </button>
                <span className="edit-sep" />
                {[
                  { id: 'all', label: `All (${counts.total})` },
                  { id: 'picked', label: `Picked (${counts.picked})` },
                  { id: 'rejected', label: `Rejected (${counts.rejected})` },
                  { id: 'edited', label: `Edited (${counts.edited})` },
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
                  className={`edit-chip ${activePhoto?.flag === 'picked' ? 'is-picked' : ''}`}
                  onClick={() => applyFlag(activePhoto?.flag === 'picked' ? 'unflagged' : 'picked')}
                  title="Pick (P)"
                >
                  ✓ Pick
                </button>
                <button
                  type="button"
                  className={`edit-chip ${activePhoto?.flag === 'rejected' ? 'is-rejected' : ''}`}
                  onClick={() => applyFlag(activePhoto?.flag === 'rejected' ? 'unflagged' : 'rejected')}
                  title="Reject (X)"
                >
                  ✕ Reject
                </button>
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
              </div>
            </div>

            {viewMode === 'grid' ? (
              <div className="edit-grid-wrap">
                {!visiblePhotos.length ? (
                  <div className="edit-grid-empty">No photos match this filter.</div>
                ) : (
                  <div className="edit-grid">
                    {visiblePhotos.map((p) => {
                      const isActive = p.id === activePhoto?.id;
                      const isSelected = selectedIds.has(p.id);
                      const edited = hasActiveEdits(p.settings);
                      return (
                        <div
                          key={p.id}
                          className={`edit-grid-card ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${p.flag === 'rejected' ? 'is-rejected' : ''}`}
                          onClick={(e) => {
                            setActiveId(p.id);
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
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
            ) : (
              <>
                <div
                  className="edit-canvas-wrap"
                  onPointerDown={() => setShowOriginal(true)}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerLeave={() => setShowOriginal(false)}
                  onPointerCancel={() => setShowOriginal(false)}
                >
                  {visiblePhotos.length ? (
                    <>
                      <canvas ref={canvasRef} className="edit-canvas" />
                      <div className={`edit-ba-pill ${showOriginal ? 'is-before' : ''}`}>
                        {showOriginal ? 'Original (Before)' : 'Hold image for Before / After'}
                      </div>
                    </>
                  ) : (
                    <div className="edit-grid-empty">No photos match this filter.</div>
                  )}
                </div>

                {visiblePhotos.length > 1 ? (
                  <div ref={filmstripRef} className="edit-filmstrip" role="listbox" aria-label="Loaded photos">
                    {visiblePhotos.map((p) => {
                      const isActive = p.id === activePhoto?.id;
                      const isSelected = selectedIds.has(p.id);
                      const edited = hasActiveEdits(p.settings);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          data-photo-id={p.id}
                          className={`edit-thumb ${isActive ? 'is-active' : ''} ${isSelected ? 'is-selected' : ''} ${p.flag === 'rejected' ? 'is-rejected' : ''}`}
                          onClick={(e) => {
                            e.currentTarget.blur();
                            setActiveId(p.id);
                            if (e.ctrlKey || e.metaKey || e.shiftKey) {
                              toggleSelectPhoto(p.id, e);
                            } else {
                              lastClickedIdRef.current = p.id;
                            }
                          }}
                          title={p.name}
                        >
                          {p.thumbUrl ? <img src={p.thumbUrl} alt={p.name} loading="lazy" /> : null}
                          {p.flag === 'picked' ? <span className="edit-strip-flag is-picked" /> : null}
                          {p.flag === 'rejected' ? <span className="edit-strip-flag is-rejected" /> : null}
                          {edited ? <span className="edit-thumb-dot" title="Edited" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </>
            )}
          </section>

          <aside className="edit-inspector">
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
              {photos.length > 1 ? (
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  disabled={!copiedSettings}
                  onClick={handlePasteAll}
                >
                  Paste All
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
                { id: 'light', label: 'Light' },
                { id: 'color', label: 'Color & HSL' },
                { id: 'effects', label: 'Effects' },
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
                </button>
              ))}
            </div>

            <div className="edit-sliders-scroll">
              {activeTab === 'light' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Exposure"
                    value={activeSettings.exposure}
                    min={-4}
                    max={4}
                    step={0.05}
                    tapStep={0.1}
                    formatValue={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
                    onChange={(v) => updateSetting('exposure', v)}
                  />
                  <LrSlider
                    label="Contrast"
                    value={activeSettings.contrast}
                    onChange={(v) => updateSetting('contrast', v)}
                  />
                  <LrSlider
                    label="Highlights"
                    value={activeSettings.highlights}
                    onChange={(v) => updateSetting('highlights', v)}
                  />
                  <LrSlider
                    label="Shadows"
                    value={activeSettings.shadows}
                    onChange={(v) => updateSetting('shadows', v)}
                  />
                  <LrSlider
                    label="Whites"
                    value={activeSettings.whites}
                    onChange={(v) => updateSetting('whites', v)}
                  />
                  <LrSlider
                    label="Blacks"
                    value={activeSettings.blacks}
                    onChange={(v) => updateSetting('blacks', v)}
                  />
                </div>
              ) : null}

              {activeTab === 'color' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Temp"
                    value={activeSettings.temp}
                    trackGradient="linear-gradient(90deg, #3b82f6 0%, #64748b 50%, #f59e0b 100%)"
                    onChange={(v) => updateSetting('temp', v)}
                  />
                  <LrSlider
                    label="Tint"
                    value={activeSettings.tint}
                    trackGradient="linear-gradient(90deg, #22c55e 0%, #64748b 50%, #ec4899 100%)"
                    onChange={(v) => updateSetting('tint', v)}
                  />
                  <LrSlider
                    label="Vibrance"
                    value={activeSettings.vibrance}
                    onChange={(v) => updateSetting('vibrance', v)}
                  />
                  <LrSlider
                    label="Saturation"
                    value={activeSettings.saturation}
                    onChange={(v) => updateSetting('saturation', v)}
                  />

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
                      onChange={(v) => updateHslSetting(activeHslChannel, 'h', v)}
                    />
                    <LrSlider
                      label={`${activeChannelMeta.label} Saturation`}
                      value={activeHsl.s}
                      onChange={(v) => updateHslSetting(activeHslChannel, 's', v)}
                    />
                    <LrSlider
                      label={`${activeChannelMeta.label} Luminance`}
                      value={activeHsl.l}
                      onChange={(v) => updateHslSetting(activeHslChannel, 'l', v)}
                    />
                  </div>
                </div>
              ) : null}

              {activeTab === 'effects' ? (
                <div className="edit-slider-group">
                  <LrSlider
                    label="Texture"
                    value={activeSettings.texture}
                    onChange={(v) => updateSetting('texture', v)}
                  />
                  <LrSlider
                    label="Clarity"
                    value={activeSettings.clarity}
                    onChange={(v) => updateSetting('clarity', v)}
                  />
                  <LrSlider
                    label="Dehaze"
                    value={activeSettings.dehaze}
                    onChange={(v) => updateSetting('dehaze', v)}
                  />
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      )}

      {exportOpen ? (
        <div className="edit-modal-backdrop" onClick={() => setExportOpen(false)}>
          <div className="edit-modal" onClick={(e) => e.stopPropagation()}>
            <div className="edit-modal-head">
              <h2>Export Photos</h2>
              <button type="button" className="edit-banner-close" onClick={() => setExportOpen(false)}>×</button>
            </div>
            <div className="edit-modal-body">
              <div className="edit-field">
                <label>Photos to Export</label>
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
                <label className="edit-checkbox-label">
                  <input
                    type="checkbox"
                    checked={useSequentialRename}
                    onChange={(e) => setUseSequentialRename(e.target.checked)}
                  />
                  <span>Sequential Rename (clean continuous numbering)</span>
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
                {exportTargetPhotos.length > 0 ? (
                  <div className="edit-rename-preview">
                    Preview:{' '}
                    <code>
                      {formatSequentialExportName({
                        useSequential: useSequentialRename,
                        prefix: renamePrefix,
                        startNumber: renameStart,
                        padLength: renamePad,
                        index: 0,
                        originalName: exportTargetPhotos[0].name,
                        extension: exportFormat === 'webp' ? 'webp' : 'jpg',
                      })}
                    </code>
                    {exportTargetPhotos.length > 1 ? (
                      <>
                        {' → '}
                        <code>
                          {formatSequentialExportName({
                            useSequential: useSequentialRename,
                            prefix: renamePrefix,
                            startNumber: renameStart,
                            padLength: renamePad,
                            index: exportTargetPhotos.length - 1,
                            originalName: exportTargetPhotos[exportTargetPhotos.length - 1].name,
                            extension: exportFormat === 'webp' ? 'webp' : 'jpg',
                          })}
                        </code>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="edit-field">
                <label>Format</label>
                <div className="edit-scope-row">
                  <button
                    type="button"
                    className={`edit-chip ${exportFormat === 'jpeg' ? 'is-active' : ''}`}
                    onClick={() => {
                      setExportFormat('jpeg');
                      setExportMaxEdge(0);
                      setExportQuality(0.9);
                    }}
                  >
                    JPEG (Client Delivery)
                  </button>
                  <button
                    type="button"
                    className={`edit-chip ${exportFormat === 'webp' ? 'is-active' : ''}`}
                    onClick={() => {
                      setExportFormat('webp');
                      setExportMaxEdge(1200);
                      setExportQuality(0.8);
                    }}
                  >
                    WebP (AI / Lightweight)
                  </button>
                </div>
              </div>

              {exportFormat === 'webp' ? (
                <div className="edit-relink-box is-ok">
                  <strong>Cloud Smart-Preview Ready</strong>
                  <span>Exports directly from Cloud R2 WebP previews — no local folder needed.</span>
                </div>
              ) : missingLocalOriginals.length === 0 ? (
                <div className="edit-relink-box is-ok">
                  <strong>All {exportTargetPhotos.length} full-res originals linked</strong>
                  <span>Ready to render full-resolution JPEG client exports.</span>
                </div>
              ) : (
                <div className="edit-relink-box is-warn">
                  <strong>
                    Missing {missingLocalOriginals.length} of {exportTargetPhotos.length} local original{' '}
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
              )}

              <div className="edit-field">
                <label>Resolution (Long Edge)</label>
                <div className="edit-scope-row">
                  {[
                    { val: 0, label: 'Original' },
                    { val: 2048, label: '2048px' },
                    { val: 1600, label: '1600px' },
                    { val: 1200, label: '1200px (AI)' },
                  ].map((r) => (
                    <button
                      key={r.val}
                      type="button"
                      className={`edit-chip ${exportMaxEdge === r.val ? 'is-active' : ''}`}
                      onClick={() => setExportMaxEdge(r.val)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="edit-field">
                <label>Quality</label>
                <div className="edit-scope-row">
                  {[0.3, 0.6, 0.7, 0.8, 0.9, 1.0].map((val) => (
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
            </div>
            <div className="edit-modal-foot">
              <button type="button" className="edit-btn edit-btn-ghost" onClick={() => setExportOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="edit-btn edit-btn-primary"
                disabled={!exportTargetPhotos.length || (exportFormat === 'jpeg' && missingLocalOriginals.length > 0)}
                onClick={handleRunExport}
              >
                {exportTargetPhotos.length > 1
                  ? `Export ${exportTargetPhotos.length} ${exportFormat === 'webp' ? 'WebP' : 'JPEG'} (ZIP)`
                  : `Export 1 ${exportFormat === 'webp' ? 'WebP' : 'JPEG'}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div className="edit-toast">{toast}</div> : null}
    </div>
  );
}
