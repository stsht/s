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
    setError('');
    try {
      const res = await fetch('/api/cull-session-update', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSession.id, clearPhotos: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not clear photos.');
      setPhotos([]);
      setCurrentPhotoId(null);
      setUploadNotice('All preview photos cleared from R2.');
    } catch (err) {
      setError(err?.message || 'Could not clear photos.');
    }
  };

  const pickedPhotos = useMemo(
    () => sortedPhotos.filter((p) => p.status === 'picked'),
    [sortedPhotos]
  );
  const solidBatches = useMemo(() => buildSolidExplorerBatches(pickedPhotos, 100), [pickedPhotos]);
  const lineListText = useMemo(
    () => pickedPhotos.map((p) => stripFileExtension(p.filename)).join('\n'),
    [pickedPhotos]
  );
  const commaListText = useMemo(
    () => pickedPhotos.map((p) => stripFileExtension(p.filename)).join(', '),
    [pickedPhotos]
  );

  const handleCopy = async (key, text) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1800);
    }
  };

  const backToSessions = () => {
    setActiveSession(null);
    setPhotos([]);
    setCurrentPhotoId(null);
    setZoomed(false);
    setShowLog(false);
    setUploadNotice('');
    loadSessions();
  };

  return (
    <div className={`cull-app ${theme === 'dark' ? 'is-dark' : 'is-light'}`}>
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
                {counts.total} files · {counts.picked} picked · {counts.rejected} rejected · {counts.unflagged} left
              </span>
            ) : (
              <span className="cull-brand-sub">Private Admin Culling · Cloud R2</span>
            )}
          </div>
        </div>
        <div className="cull-topbar-right">
          {!activeSession ? (
            <>
              <a className="cull-btn cull-btn-ghost" href="/db">Database</a>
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
                accept="image/*"
                multiple
                hidden
                onChange={handleFilesSelected}
              />
              <button
                type="button"
                className="cull-btn cull-btn-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="upload" size={15} />
                <span>{uploading ? 'Uploading…' : 'Upload'}</span>
              </button>
              <button
                type="button"
                className="cull-btn cull-btn-soft"
                disabled={!pickedPhotos.length}
                onClick={() => setExportOpen(true)}
              >
                <Icon name="copy" size={15} />
                <span>Export ({pickedPhotos.length})</span>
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

      {error ? <div className="cull-banner is-error">{error}</div> : null}
      {migrationMissing ? (
        <div className="cull-banner is-warn">
          Database tables for <code>/cull</code> are not created yet. Run <code>db-migration-part-19.sql</code> in Supabase first.
        </div>
      ) : null}

      {!activeSession ? (
        <main className="cull-home">
          {loadingSessions ? (
            <div className="cull-empty">Loading culling sessions…</div>
          ) : !sessions.length ? (
            <div className="cull-empty">
              <p>No culling sessions yet.</p>
              <button type="button" className="cull-btn cull-btn-primary" onClick={() => setCreateOpen(true)}>
                <Icon name="plus" size={15} />
                <span>Create First Event</span>
              </button>
            </div>
          ) : (
            <div className="cull-session-grid">
              {sessions.map((session) => {
                const reviewed = (session.picked || 0) + (session.rejected || 0);
                const pct = session.total > 0 ? Math.round((reviewed / session.total) * 100) : 0;
                const seq = summarizeSessionSequence(session.filenames || []);
                return (
                  <article key={session.id} className="cull-session-card">
                    <div className="cull-session-head">
                      <div>
                        <h2 className="cull-session-title">{session.title}</h2>
                        <div className="cull-session-meta">
                          <span>{session.total} files</span>
                          <span>·</span>
                          <span className="is-picked">{session.picked} picked</span>
                          <span>·</span>
                          <span className="is-rejected">{session.rejected} rejected</span>
                          <span>·</span>
                          <span>{session.unflagged} left</span>
                        </div>
                      </div>
                      {session.total > 0 ? (
                        <span className={`cull-pill ${seq.missingCount > 0 ? 'is-warn' : 'is-ok'}`}>
                          {seq.missingCount > 0 ? `Missing ${seq.missingCount}` : 'Complete'}
                        </span>
                      ) : (
                        <span className="cull-pill">Empty</span>
                      )}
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
                          onClick={() => handleDeleteSession(session)}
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
          )}
        </main>
      ) : (
        <main className="cull-workspace">
          {uploadProgress ? (
            <div className="cull-upload-bar">
              <div className="cull-upload-bar-text">
                <span>
                  Uploading {uploadProgress.done} / {uploadProgress.total}
                  {uploadProgress.skipped > 0 ? ` · ${uploadProgress.skipped} duplicate skipped` : ''}
                  {uploadProgress.failed > 0 ? ` · ${uploadProgress.failed} failed` : ''}
                </span>
                <strong>{Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%</strong>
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

          {sortedPhotos.length > 0 ? (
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
                </div>
                <div className="cull-seq-actions">
                  <button type="button" className="cull-link-btn" onClick={() => setShowLog((v) => !v)}>
                    {showLog ? 'Hide Log' : `View Log (${sortedPhotos.length})`}
                  </button>
                  <button type="button" className="cull-link-btn is-danger" onClick={handleClearPhotos}>
                    Clear Photos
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
            <div className="cull-filter-tabs" role="tablist">
              {[
                { key: 'all', label: `All (${counts.total})` },
                { key: 'unflagged', label: `Left (${counts.unflagged})` },
                { key: 'picked', label: `Picked (${counts.picked})` },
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
                  onClick={() => { setViewMode('single'); setZoomed(false); }}
                >
                  <Icon name="single" size={14} />
                  <span>Single</span>
                </button>
                <button
                  type="button"
                  className={viewMode === 'grid' ? 'is-active' : ''}
                  onClick={() => { setViewMode('grid'); setZoomed(false); }}
                >
                  <Icon name="grid" size={14} />
                  <span>Grid</span>
                </button>
              </div>
            </div>
          </section>

          {loadingPhotos ? (
            <div className="cull-empty">Loading photos…</div>
          ) : !sortedPhotos.length ? (
            <div className="cull-empty">
              <p>No photos uploaded for this event yet.</p>
              <button
                type="button"
                className="cull-btn cull-btn-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="upload" size={15} />
                <span>Upload Event Photos</span>
              </button>
            </div>
          ) : !filteredPhotos.length ? (
            <div className="cull-empty">
              <p>No photos in "{filter}".</p>
              <button type="button" className="cull-btn cull-btn-soft" onClick={() => setFilter('all')}>
                Show All ({counts.total})
              </button>
            </div>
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
                {currentIndex > 0 ? (
                  <button
                    type="button"
                    className="cull-nav-arrow is-prev"
                    onClick={() => goRelative(-1)}
                    aria-label="Previous photo"
                  >
                    <Icon name="back" size={18} />
                  </button>
                ) : null}

                <div className="cull-stage-img-wrap" onDoubleClick={() => setZoomed((z) => !z)}>
                  <img
                    src={currentPhoto.imageUrl}
                    alt={currentPhoto.filename}
                    className={`cull-stage-img ${zoomed ? 'is-zoomed' : ''}`}
                    draggable={false}
                  />
                  {currentPhoto.status === 'picked' ? (
                    <span className="cull-status-badge is-picked">Picked</span>
                  ) : currentPhoto.status === 'rejected' ? (
                    <span className="cull-status-badge is-rejected">Rejected</span>
                  ) : null}
                </div>

                {currentIndex < filteredPhotos.length - 1 ? (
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
                  <span className="cull-photo-counter">{currentIndex + 1} / {filteredPhotos.length}</span>
                  <strong className="cull-photo-name">{stripFileExtension(currentPhoto.filename)}</strong>
                </div>
                <div className="cull-action-bar">
                  <button
                    type="button"
                    className={`cull-action-btn is-reject ${currentPhoto.status === 'rejected' ? 'is-active' : ''}`}
                    onClick={() => setPhotoStatus(currentPhoto, 'rejected', autoNext)}
                  >
                    <Icon name="x" size={16} />
                    <span>Reject</span>
                    <kbd>X</kbd>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-unflag ${currentPhoto.status === 'unflagged' ? 'is-active' : ''}`}
                    onClick={() => setPhotoStatus(currentPhoto, 'unflagged', false)}
                  >
                    <span>Unflag</span>
                    <kbd>U</kbd>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-pick ${currentPhoto.status === 'picked' ? 'is-active' : ''}`}
                    onClick={() => setPhotoStatus(currentPhoto, 'picked', autoNext)}
                  >
                    <Icon name="check" size={16} />
                    <span>Pick</span>
                    <kbd>P</kbd>
                  </button>
                  <button
                    type="button"
                    className={`cull-action-btn is-zoom ${zoomed ? 'is-active' : ''}`}
                    onClick={() => setZoomed((z) => !z)}
                    title="Toggle 2x Zoom (Z)"
                  >
                    <Icon name="zoom" size={16} />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section className="cull-grid">
              {filteredPhotos.map((photo) => (
                <div
                  key={photo.id}
                  className={`cull-grid-card is-${photo.status || 'unflagged'} ${photo.id === currentPhotoId ? 'is-current' : ''}`}
                >
                  <button
                    type="button"
                    className="cull-grid-thumb-btn"
                    onClick={() => {
                      setCurrentPhotoId(photo.id);
                      setViewMode('single');
                      setZoomed(false);
                      if (activeSession?.id) scheduleBookmarkSave(activeSession.id, photo.filename);
                    }}
                  >
                    <img src={photo.imageUrl} alt={photo.filename} loading="lazy" />
                  </button>
                  <div className="cull-grid-foot">
                    <span className="cull-grid-name">{stripFileExtension(photo.filename)}</span>
                    <div className="cull-grid-quick">
                      <button
                        type="button"
                        className={`cull-mini-btn is-reject ${photo.status === 'rejected' ? 'is-active' : ''}`}
                        onClick={() => setPhotoStatus(photo, photo.status === 'rejected' ? 'unflagged' : 'rejected', false)}
                        title="Reject"
                      >
                        <Icon name="x" size={12} />
                      </button>
                      <button
                        type="button"
                        className={`cull-mini-btn is-pick ${photo.status === 'picked' ? 'is-active' : ''}`}
                        onClick={() => setPhotoStatus(photo, photo.status === 'picked' ? 'unflagged' : 'picked', false)}
                        title="Pick"
                      >
                        <Icon name="check" size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </section>
          )}
        </main>
      )}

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

      {exportOpen ? (
        <div className="cull-modal-backdrop" onClick={() => setExportOpen(false)}>
          <div className="cull-modal cull-export-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cull-modal-head">
              <div>
                <h3>Export Picked ({pickedPhotos.length})</h3>
                <p className="cull-modal-sub">Paste directly into Solid Explorer search → Select All → Move to _PICKED</p>
              </div>
              <button type="button" className="cull-btn cull-btn-ghost cull-btn-icon" onClick={() => setExportOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="cull-modal-body">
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
                              : `All ${batch.count} Picked Files`}
                          </strong>
                          <span className="cull-batch-chars">{batch.query.length.toLocaleString()} chars</span>
                        </div>
                        <button
                          type="button"
                          className={`cull-btn ${copiedKey === key ? 'cull-btn-ok' : 'cull-btn-primary'}`}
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

              <div className="cull-export-section">
                <div className="cull-export-label">Other Formats</div>
                <div className="cull-export-other">
                  <button
                    type="button"
                    className={`cull-btn ${copiedKey === 'lines' ? 'cull-btn-ok' : 'cull-btn-soft'}`}
                    onClick={() => handleCopy('lines', lineListText)}
                  >
                    <Icon name={copiedKey === 'lines' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'lines' ? 'Copied' : 'Copy 1 Per Line'}</span>
                  </button>
                  <button
                    type="button"
                    className={`cull-btn ${copiedKey === 'comma' ? 'cull-btn-ok' : 'cull-btn-soft'}`}
                    onClick={() => handleCopy('comma', commaListText)}
                  >
                    <Icon name={copiedKey === 'comma' ? 'check' : 'copy'} size={14} />
                    <span>{copiedKey === 'comma' ? 'Copied' : 'Copy Comma (Lightroom)'}</span>
                  </button>
                </div>
              </div>

              <textarea
                className="cull-export-preview"
                readOnly
                rows={6}
                value={lineListText}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}