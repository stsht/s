import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzePrintPhotoSequence,
  buildSolidExplorerBatches,
  compressImageToWebp,
  sortPrintPhotos,
  stripFileExtension,
} from '../../utils/printSelection.js';

const THEME_STORAGE_KEY = 'starshots_cull_theme';
const AUTO_NEXT_STORAGE_KEY = 'starshots_cull_auto_next';
const UPLOAD_CONCURRENCY = 5;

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
    case 'copy':
      return <svg {...props}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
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
    case 'refresh':
      return <svg {...props}><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>;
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

function getInitialAutoNext() {
  try {
    const saved = localStorage.getItem(AUTO_NEXT_STORAGE_KEY);
    if (saved === '0') return false;
  } catch {}
  return true;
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

function summarizeSessionSequence(filenames = []) {
  if (!filenames.length) return { missingCount: 0, groups: [] };
  const fakePhotos = filenames.map((fn, idx) => ({ id: String(idx), filename: fn }));
  const groups = analyzePrintPhotoSequence(fakePhotos);
  const missingCount = groups.reduce((acc, g) => acc + Number(g.missingCount || 0), 0);
  return { missingCount, groups };
}

export function CullPage() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [sessions, setSessions] = useState([]);
  const [dbEvents, setDbEvents] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [error, setError] = useState('');

  // Create session modal
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [creating, setCreating] = useState(false);

  // Active session state
  const [activeSession, setActiveSession] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [filter, setFilter] = useState('all'); // 'all' | 'unflagged' | 'picked' | 'rejected'
  const [viewMode, setViewMode] = useState('single'); // 'single' | 'grid'
  const [autoNext, setAutoNext] = useState(getInitialAutoNext);
  const [currentPhotoId, setCurrentPhotoId] = useState(null);
  const [zoomed, setZoomed] = useState(false);
  const [showLog, setShowLog] = useState(false);

  // Upload state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadNotice, setUploadNotice] = useState('');
  const fileInputRef = useRef(null);

  // Export modal
  const [exportOpen, setExportOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Touch swipe tracking
  const touchStartRef = useRef(null);
  const bookmarkTimerRef = useRef(null);

  useEffect(() => {
    document.documentElement.dataset.cullTheme = theme;
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem(AUTO_NEXT_STORAGE_KEY, autoNext ? '1' : '0'); } catch {}
  }, [autoNext]);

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
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      setDbEvents(Array.isArray(data.events) ? data.events : []);
      setMigrationMissing(!!data.migrationMissing);
    } catch (err) {
      setError(err?.message || 'Could not load culling sessions.');
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const openSession = useCallback(async (session) => {
    if (!session?.id) return;
    setActiveSession(session);
    setLoadingPhotos(true);
    setFilter('all');
    setViewMode('single');
    setZoomed(false);
    setShowLog(false);
    setUploadNotice('');
    setError('');
    try {
      const res = await fetch(`/api/cull-photos?sessionId=${encodeURIComponent(session.id)}`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load photos.');
      const sorted = sortPrintPhotos(Array.isArray(data.photos) ? data.photos : []);
      setPhotos(sorted);
      const sess = data.session || session;
      setActiveSession(sess);
      // Jump straight to saved resume bookmark if available
      if (sorted.length) {
        const bookmarked = sess.last_filename
          ? sorted.find((p) => String(p.filename).toLowerCase() === String(sess.last_filename).toLowerCase())
          : null;
        setCurrentPhotoId(bookmarked ? bookmarked.id : sorted[0].id);
      } else {
        setCurrentPhotoId(null);
      }
    } catch (err) {
      setError(err?.message || 'Could not load photos.');
    } finally {
      setLoadingPhotos(false);
    }
  }, []);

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
      await loadSessions();
      if (data.session) openSession(data.session);
    } catch (err) {
      setError(err?.message || 'Could not create session.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteSession = async (session) => {
    if (!session?.id) return;
    if (!window.confirm(`Delete "${session.title}" and remove all its R2 preview photos?`)) return;
    setError('');
    try {
      const res = await fetch('/api/cull-sessions-delete', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not delete session.');
      if (activeSession?.id === session.id) {
        setActiveSession(null);
        setPhotos([]);
      }
      await loadSessions();
    } catch (err) {
      setError(err?.message || 'Could not delete session.');
    }
  };

  // Counts & derived lists
  const sortedPhotos = useMemo(() => sortPrintPhotos(photos), [photos]);
  const counts = useMemo(() => {
    let picked = 0;
    let rejected = 0;
    let unflagged = 0;
    for (const p of sortedPhotos) {
      if (p.status === 'picked') picked += 1;
      else if (p.status === 'rejected') rejected += 1;
      else unflagged += 1;
    }
    return { total: sortedPhotos.length, picked, rejected, unflagged };
  }, [sortedPhotos]);

  const filteredPhotos = useMemo(() => {
    if (filter === 'all') return sortedPhotos;
    return sortedPhotos.filter((p) => (p.status || 'unflagged') === filter);
  }, [sortedPhotos, filter]);

  const sequenceGroups = useMemo(() => analyzePrintPhotoSequence(sortedPhotos), [sortedPhotos]);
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

  // Keep currentPhotoId valid when filter changes
  useEffect(() => {
    if (!filteredPhotos.length) {
      setCurrentPhotoId(null);
      return;
    }
    if (!filteredPhotos.some((p) => p.id === currentPhotoId)) {
      setCurrentPhotoId(filteredPhotos[0].id);
    }
  }, [filteredPhotos, currentPhotoId]);

  // Preload next 2 photos in Single view for instant flipping
  useEffect(() => {
    if (viewMode !== 'single' || currentIndex < 0) return;
    const toPreload = [filteredPhotos[currentIndex + 1], filteredPhotos[currentIndex + 2]].filter(Boolean);
    toPreload.forEach((p) => {
      const img = new Image();
      img.src = p.imageUrl;
    });
  }, [viewMode, currentIndex, filteredPhotos]);

  // Debounced bookmark save when navigating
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

  const goRelative = useCallback((delta) => {
    if (!filteredPhotos.length) return;
    const nextIdx = Math.min(filteredPhotos.length - 1, Math.max(0, currentIndex + delta));
    const target = filteredPhotos[nextIdx];
    if (target) {
      setCurrentPhotoId(target.id);
      setZoomed(false);
      if (activeSession?.id) scheduleBookmarkSave(activeSession.id, target.filename);
    }
  }, [filteredPhotos, currentIndex, activeSession, scheduleBookmarkSave]);

  const setPhotoStatus = useCallback(async (photo, nextStatus, shouldAdvance = false) => {
    if (!photo?.id || !activeSession?.id) return;
    const prevStatus = photo.status || 'unflagged';
    const nextInList = filteredPhotos[currentIndex + 1] || filteredPhotos[currentIndex - 1] || null;
    const bookmarkFilename = (shouldAdvance && nextInList) ? nextInList.filename : photo.filename;

    // Optimistic update
    setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: nextStatus } : p)));
    setActiveSession((prev) => (prev ? { ...prev, last_filename: bookmarkFilename } : prev));

    if (shouldAdvance && viewMode === 'single' && nextInList) {
      setCurrentPhotoId(nextInList.id);
      setZoomed(false);
    }

    try {
      const res = await fetch('/api/cull-photo-status', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession.id,
          photoId: photo.id,
          status: nextStatus,
          lastFilename: bookmarkFilename,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
    } catch {
      // Revert on failure
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, status: prevStatus } : p)));
      setError('Could not save status. Check your connection and try again.');
    }
  }, [activeSession, filteredPhotos, currentIndex, viewMode]);

  // Keyboard shortcuts inside active session
  useEffect(() => {
    if (!activeSession || exportOpen || createOpen) return undefined;
    const onKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
      const key = e.key.toLowerCase();
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goRelative(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goRelative(-1);
      } else if (key === 'p' && currentPhoto) {
        e.preventDefault();
        setPhotoStatus(currentPhoto, 'picked', autoNext);
      } else if (key === 'x' && currentPhoto) {
        e.preventDefault();
        setPhotoStatus(currentPhoto, 'rejected', autoNext);
      } else if (key === 'u' && currentPhoto) {
        e.preventDefault();
        setPhotoStatus(currentPhoto, 'unflagged', false);
      } else if (key === 'z' && viewMode === 'single' && currentPhoto) {
        e.preventDefault();
        setZoomed((z) => !z);
      } else if (key === 'g') {
        e.preventDefault();
        setViewMode((m) => (m === 'single' ? 'grid' : 'single'));
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSession, exportOpen, createOpen, goRelative, currentPhoto, setPhotoStatus, autoNext, viewMode]);

  // Zero-CPU duplicate pre-check BEFORE compressing or uploading
  const handleFilesSelected = async (event) => {
    const rawFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (!rawFiles.length || !activeSession?.id) return;

    setError('');
    setUploadNotice('');

    // Step 0: instant filename deduplication BEFORE touching a single pixel
    const existingSet = new Set(
      photos.map((p) => String(p.filename || '').trim().toLowerCase()).filter(Boolean)
    );
    const seenInBatch = new Set();
    const toUpload = [];
    let skippedDupes = 0;

    for (const file of rawFiles) {
      const cleanName = String(file.name || '').trim();
      const key = cleanName.toLowerCase();
      if (!key || existingSet.has(key) || seenInBatch.has(key)) {
        skippedDupes += 1;
        continue;
      }
      seenInBatch.add(key);
      toUpload.push(file);
    }

    if (!toUpload.length) {
      setUploadNotice(`All ${skippedDupes} selected file${skippedDupes === 1 ? '' : 's'} already uploaded — skipped instantly (0% CPU).`);
      return;
    }

    toUpload.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

    setUploading(true);
    setUploadProgress({ done: 0, total: toUpload.length, skipped: skippedDupes, failed: 0 });

    const baseOrder = photos.length;
    let cursor = 0;
    let doneCount = 0;
    let failedCount = 0;
    let serverSkipped = 0;
    const uploadedPhotos = [];

    const uploadOne = async (file, order) => {
      const blob = await compressImageToWebp(file, 1600, 0.80);
      const form = new FormData();
      form.append('sessionId', activeSession.id);
      form.append('filename', file.name);
      form.append('sortOrder', String(order));
      form.append('file', blob, file.name);
      const res = await fetch('/api/cull-photo-upload', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      return data;
    };

    const worker = async () => {
      while (cursor < toUpload.length) {
        const idx = cursor;
        cursor += 1;
        const file = toUpload[idx];
        let result = null;
        try {
          result = await uploadOne(file, baseOrder + idx);
        } catch {
          try {
            result = await uploadOne(file, baseOrder + idx);
          } catch {
            failedCount += 1;
          }
        }
        if (result?.photo) {
          if (result.skipped) serverSkipped += 1;
          uploadedPhotos.push(result.photo);
        }
        doneCount += 1;
        setUploadProgress({
          done: doneCount,
          total: toUpload.length,
          skipped: skippedDupes + serverSkipped,
          failed: failedCount,
        });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(UPLOAD_CONCURRENCY, toUpload.length) }, () => worker())
    );

    if (uploadedPhotos.length) {
      setPhotos((prev) => {
        const byId = new Map(prev.map((p) => [p.id, p]));
        for (const p of uploadedPhotos) byId.set(p.id, p);
        const merged = sortPrintPhotos(Array.from(byId.values()));
        if (!currentPhotoId && merged.length) setCurrentPhotoId(merged[0].id);
        return merged;
      });
    }

    const totalSkipped = skippedDupes + serverSkipped;
    const addedCount = uploadedPhotos.length - serverSkipped;
    const parts = [];
    if (addedCount > 0) parts.push(`Uploaded ${addedCount} new`);
    if (totalSkipped > 0) parts.push(`skipped ${totalSkipped} duplicate${totalSkipped === 1 ? '' : 's'} instantly`);
    if (failedCount > 0) parts.push(`${failedCount} failed`);
    setUploadNotice(parts.join(' · ') || 'Upload complete.');
    setUploading(false);
    setUploadProgress(null);
  };

  const handleClearPhotos = async () => {
    if (!activeSession?.id || !photos.length) return;
    if (!window.confirm(`Clear all ${photos.length} R2 preview photos from "${activeSession.title}"? This frees R2 storage and cannot be undone.`)) return;