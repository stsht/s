import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  compressHighlightImage,
  MAX_HERO_HIGHLIGHTS,
  normalizeHeroHighlights,
  shuffleArray,
} from '../../../utils/highlights.js';
import { shareOrDownloadStoryPolaroid } from '../../../utils/storyPolaroid.js';

export function DeliveryHighlightsSection({ deliveryId, folderName = '', driveUrl = '' }) {
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const fileInputRef = useRef(null);

  // Google Drive picker state
  const [driveOpen, setDriveOpen] = useState(false);
  const [driveStatus, setDriveStatus] = useState(null);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState('');
  const [driveFolders, setDriveFolders] = useState([]);
  const [activeFolder, setActiveFolder] = useState(null);
  const [folderQuery, setFolderQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState([]);
  const [driveNextPage, setDriveNextPage] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirmDriveShuffle, setConfirmDriveShuffle] = useState(false);
  const [focalStatusById, setFocalStatusById] = useState({}); // { [id]: 'saving' | 'saved' | 'error' }
  const [draggingId, setDraggingId] = useState('');
  const [sharingStory, setSharingStory] = useState(false);
  const panStateRef = useRef(null);

  useEffect(() => {
    if (!confirmDriveShuffle) return undefined;
    const t = setTimeout(() => setConfirmDriveShuffle(false), 4000);
    return () => clearTimeout(t);
  }, [confirmDriveShuffle]);

  useEffect(() => {
    if (!deliveryId) {
      setHighlights([]);
      setLoading(false);
      return undefined;
    }
    let active = true;
    function loadHighlights(silent = false) {
      if (!silent) {
        setLoading(true);
        setStatusMsg('');
      }
      fetch(`/api/delivery-highlights?deliveryId=${encodeURIComponent(deliveryId)}`, {
        credentials: 'same-origin',
      })
        .then((res) => res.json())
        .then((data) => {
          if (!active || !data?.ok) return;
          setHighlights(Array.isArray(data.highlights) ? data.highlights : []);
        })
        .catch(() => {})
        .finally(() => {
          if (active && !silent) setLoading(false);
        });
    }
    loadHighlights(false);
    function handleExternalUpdate(event) {
      if (String(event?.detail?.deliveryId || '') === String(deliveryId)) {
        loadHighlights(true);
      }
    }
    window.addEventListener('ss:highlights-updated', handleExternalUpdate);
    return () => {
      active = false;
      window.removeEventListener('ss:highlights-updated', handleExternalUpdate);
    };
  }, [deliveryId]);

  const heroPhotos = useMemo(() => normalizeHeroHighlights(highlights), [highlights]);
  const remainingSlots = Math.max(0, MAX_HERO_HIGHLIGHTS - heroPhotos.length);
  const isReplaceMode = remainingSlots <= 0;
  const pickLimit = isReplaceMode ? MAX_HERO_HIGHLIGHTS : remainingSlots;

  async function uploadSingleHighlight(file) {
    const compressed = await compressHighlightImage(file, 'peek');
    const form = new FormData();
    form.append('deliveryId', String(deliveryId));
    form.append('role', 'peek');
    form.append('filename', compressed.filename);
    form.append('width', String(compressed.width));
    form.append('height', String(compressed.height));
    form.append('file', compressed.blob, compressed.filename);

    const res = await fetch('/api/delivery-highlight-upload', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Upload failed (${res.status}).`);
    }
    return data.highlight;
  }

  async function handleFilesChange(event) {
    const picked = Array.from(event.target.files || []).filter((f) => f.type.startsWith('image/'));
    event.target.value = '';
    if (!picked.length || uploading || remainingSlots <= 0) return;

    const batch = picked.slice(0, remainingSlots);
    const clipped = picked.length > remainingSlots;
    setUploading(true);
    let uploadedCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < batch.length; i += 1) {
        setStatusMsg(`Compressing & uploading ${i + 1} / ${batch.length} (1600px WebP)…`);
        try {
          const uploaded = await uploadSingleHighlight(batch[i]);
          uploadedCount += 1;
          setHighlights((prev) => [...prev, uploaded]);
        } catch {
          failedCount += 1;
        }
      }
      if (failedCount > 0) {
        setStatusMsg(`Uploaded ${uploadedCount}, failed ${failedCount}.`);
      } else if (clipped) {
        setStatusMsg(`Uploaded ${uploadedCount} (capped at ${MAX_HERO_HIGHLIGHTS} hero photos).`);
      } else {
        setStatusMsg(`Uploaded ${uploadedCount} hero ${uploadedCount === 1 ? 'photo' : 'photos'}.`);
      }
    } finally {
      setUploading(false);
    }
  }

  async function saveHeroFocal(itemId, focalX, focalY) {
    if (!deliveryId || !itemId) return;
    setFocalStatusById((prev) => ({ ...prev, [itemId]: 'saving' }));
    try {
      const res = await fetch('/api/delivery-highlight-focal', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId, id: itemId, focalX, focalY }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not save framing.');
      }
      setFocalStatusById((prev) => ({ ...prev, [itemId]: 'saved' }));
    } catch (err) {
      setFocalStatusById((prev) => ({ ...prev, [itemId]: 'error' }));
      setStatusMsg(err?.message || 'Could not save photo framing.');
    }
  }

  function handleThumbPointerDown(e, item) {
    if (e.target.closest('.dd-highlights-thumb-remove')) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const startX = Number.isFinite(Number(item.focalX)) ? Number(item.focalX) : 50;
    const startY = Number.isFinite(Number(item.focalY)) ? Number(item.focalY) : 50;
    panStateRef.current = {
      id: item.id,
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      startX,
      startY,
      nextX: startX,
      nextY: startY,
      width: rect.width,
      height: rect.height,
      moved: false,
    };
    setDraggingId(item.id);
  }

  function handleThumbPointerMove(e, item) {
    const pan = panStateRef.current;
    if (!pan || pan.id !== item.id || pan.pointerId !== e.pointerId) return;
    const dx = e.clientX - pan.clientX;
    const dy = e.clientY - pan.clientY;
    if (!pan.moved && Math.hypot(dx, dy) < 3) return;
    pan.moved = true;
    const nextX = Math.max(0, Math.min(100, Math.round(pan.startX - (dx / pan.width) * 120)));
    const nextY = Math.max(0, Math.min(100, Math.round(pan.startY - (dy / pan.height) * 120)));
    if (nextX === pan.nextX && nextY === pan.nextY) return;
    pan.nextX = nextX;
    pan.nextY = nextY;
    setHighlights((prev) => prev.map((h) => (
      h.id === item.id ? { ...h, focalX: nextX, focalY: nextY } : h
    )));
  }

  function handleThumbPointerUp(e, item) {
    const pan = panStateRef.current;
    if (!pan || pan.id !== item.id || pan.pointerId !== e.pointerId) return;
    panStateRef.current = null;
    setDraggingId('');
    if (pan.moved && (pan.nextX !== pan.startX || pan.nextY !== pan.startY)) {
      saveHeroFocal(item.id, pan.nextX, pan.nextY);
    }
  }

  function handleThumbDoubleClick(e, item) {
    if (e.target.closest('.dd-highlights-thumb-remove')) return;
    if ((item.focalX ?? 50) === 50 && (item.focalY ?? 50) === 50) return;
    setHighlights((prev) => prev.map((h) => (
      h.id === item.id ? { ...h, focalX: 50, focalY: 50 } : h
    )));
    saveHeroFocal(item.id, 50, 50);
  }

  async function handleShareStory() {
    if (!heroPhotos.length || sharingStory || uploading) return;
    setSharingStory(true);
    setStatusMsg('Creating Polaroid Story…');
    try {
      const res = await shareOrDownloadStoryPolaroid({
        photos: heroPhotos,
        name: folderName,
        mode: heroPhotos.length >= 2 ? 'collage' : 'single',
      });
      if (res.method === 'download') {
        setStatusMsg('Polaroid Story saved ✓');
      } else if (res.method === 'share') {
        setStatusMsg('Ready to share ✓');
      } else {
        setStatusMsg('');
      }
    } catch (err) {
      setStatusMsg(err?.message || 'Could not create Polaroid Story.');
    } finally {
      setSharingStory(false);
    }
  }

  async function handleDelete(item) {
    if (!item?.id || deletingId || uploading) return;
    setDeletingId(item.id);
    setStatusMsg('');
    try {
      const res = await fetch('/api/delivery-highlight-delete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId, id: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Delete failed.');
      setHighlights((prev) => prev.filter((row) => row.id !== item.id));
      setStatusMsg('Hero photo removed.');
    } catch (err) {
      setStatusMsg(err?.message || 'Could not remove photo.');
    } finally {
      setDeletingId('');
    }
  }

  async function loadFolderImages(folder, append = false, pageToken = '') {
    if (!folder?.id) return;
    setDriveLoading(true);
    setDriveError('');
    try {
      const qs = new URLSearchParams({ folderId: folder.id });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await fetch(`/api/google-drive-list-images?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not load Drive images.');
      }
      setActiveFolder(folder);
      setDriveFiles((prev) => (append ? [...prev, ...(data.files || [])] : (data.files || [])));
      setDriveNextPage(data.nextPageToken || '');
      if (!append) setSelectedIds([]);
    } catch (err) {
      setDriveError(err?.message || 'Could not load Drive images.');
    } finally {
      setDriveLoading(false);
    }
  }

  async function searchDriveFolders(customQuery = '', customUrl = '') {
    setDriveLoading(true);
    setDriveError('');
    try {
      const qs = new URLSearchParams();
      if (customUrl) qs.set('url', customUrl);
      if (customQuery) qs.set('name', customQuery);
      qs.set('rootFolder', '@starshots.id');
      const res = await fetch(`/api/google-drive-find-folder?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not search Google Drive.');
      }
      const list = Array.isArray(data.folders) ? data.folders : [];
      setDriveFolders(list);
      if (list.length === 1 || (data.matchedBy === 'url' && list.length > 0)) {
        await loadFolderImages(list[0], false, '');
      } else {
        setActiveFolder(null);
        setDriveFiles([]);
        setDriveNextPage('');
      }
    } catch (err) {
      setDriveError(err?.message || 'Could not search Google Drive.');
    } finally {
      setDriveLoading(false);
    }
  }

  async function openDrivePicker() {
    if (uploading) return;
    setDriveOpen(true);
    setDriveError('');
    setDriveFolders([]);
    setActiveFolder(null);
    setDriveFiles([]);
    setSelectedIds([]);
    setFolderQuery(folderName || '');
    setDriveLoading(true);
    try {
      const res = await fetch('/api/google-drive-status', { credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not check Google Drive connection.');
      }
      setDriveStatus(data);
      if (data.connected && !data.needsReconnect) {
        const cleanFolder = String(folderName || '').trim();
        await searchDriveFolders(cleanFolder === 'TBA' ? '' : cleanFolder, driveUrl);
      }
    } catch (err) {
      setDriveError(err?.message || 'Could not open Google Drive picker.');
    } finally {
      setDriveLoading(false);
    }
  }

  function toggleDriveSelection(fileId) {
    setSelectedIds((prev) => {
      if (prev.includes(fileId)) return prev.filter((id) => id !== fileId);
      if (prev.length >= pickLimit) return prev;
      return [...prev, fileId];
    });
  }

  async function handleImportSelectedFromDrive() {
    if (!selectedIds.length || uploading) return;
    const replacing = isReplaceMode;
    const chosen = selectedIds
      .map((id) => driveFiles.find((f) => f.id === id))
      .filter(Boolean)
      .slice(0, pickLimit);
    if (!chosen.length) return;
    setDriveOpen(false);
    setUploading(true);
    let uploadedCount = 0;
    let failedCount = 0;

    try {
      const stagedFiles = [];
      for (let i = 0; i < chosen.length; i += 1) {
        const item = chosen[i];
        setStatusMsg(`Preparing from Drive ${i + 1} / ${chosen.length}…`);
        try {
          const res = await fetch(
            `/api/google-drive-file?id=${encodeURIComponent(item.id)}&variant=preview`,
            { credentials: 'same-origin' },
          );
          if (!res.ok) throw new Error('Drive fetch failed');
          const blob = await res.blob();
          stagedFiles.push(new File([blob], item.name || `drive-${i + 1}.jpg`, {
            type: blob.type || item.mimeType || 'image/jpeg',
          }));
        } catch {
          failedCount += 1;
        }
      }

      if (!stagedFiles.length) {
        setStatusMsg('Could not load selected photos from Drive.');
        return;
      }

      if (replacing && heroPhotos.length > 0) {
        setStatusMsg('Replacing existing Hero Highlights…');
        await Promise.all(
          heroPhotos.map((item) =>
            fetch('/api/delivery-highlight-delete', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ deliveryId, id: item.id }),
            }).catch(() => null),
          ),
        );
        setHighlights([]);
      }

      for (let i = 0; i < stagedFiles.length; i += 1) {
        setStatusMsg(`${replacing ? 'Replacing' : 'Importing'} Hero ${i + 1} / ${stagedFiles.length} (1600px WebP)…`);
        try {
          const uploaded = await uploadSingleHighlight(stagedFiles[i]);
          uploadedCount += 1;
          setHighlights((prev) => [...prev, uploaded]);
        } catch {
          failedCount += 1;
        }
      }
      window.dispatchEvent(new CustomEvent('ss:highlights-updated', { detail: { deliveryId } }));
      if (failedCount > 0) {
        setStatusMsg(`${replacing ? 'Replaced' : 'Imported'} ${uploadedCount} from Drive, ${failedCount} failed.`);
      } else {
        setStatusMsg(`${replacing ? 'Replaced' : 'Imported'} ${uploadedCount} hero ${uploadedCount === 1 ? 'photo' : 'photos'} from Drive ✓`);
      }
    } finally {
      setUploading(false);
    }
  }

  async function handleShuffleFromDrive() {
    if (uploading || loading) return;
    if (heroPhotos.length > 0 && !confirmDriveShuffle) {
      setConfirmDriveShuffle(true);
      return;
    }
    setConfirmDriveShuffle(false);
    setUploading(true);
    setStatusMsg('Finding Drive folder…');
    try {
      const statusRes = await fetch('/api/google-drive-status', { credentials: 'same-origin' });
      const statusData = await statusRes.json().catch(() => ({}));
      if (!statusRes.ok || !statusData?.ok || !statusData.connected || statusData.needsReconnect) {
        throw new Error('Connect Google Drive first (via Pick from Drive).');
      }

      const cleanFolder = String(folderName || '').trim();
      const qs = new URLSearchParams();
      if (driveUrl) qs.set('url', driveUrl);
      if (cleanFolder && cleanFolder !== 'TBA') qs.set('name', cleanFolder);
      qs.set('rootFolder', '@starshots.id');
      const findRes = await fetch(`/api/google-drive-find-folder?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      const findData = await findRes.json().catch(() => ({}));
      const folders = Array.isArray(findData?.folders) ? findData.folders : [];
      if (!findRes.ok || !findData?.ok || !folders.length) {
        throw new Error('No matching folder found in @starshots.id.');
      }

      setStatusMsg('Listing photos from Drive…');
      const listRes = await fetch(
        `/api/google-drive-list-images?folderId=${encodeURIComponent(folders[0].id)}`,
        { credentials: 'same-origin' },
      );
      const listData = await listRes.json().catch(() => ({}));
      const files = Array.isArray(listData?.files) ? listData.files : [];
      if (!listRes.ok || !listData?.ok || !files.length) {
        throw new Error('No photos found in this Drive folder.');
      }

      const chosen = shuffleArray(files).slice(0, MAX_HERO_HIGHLIGHTS);
      if (heroPhotos.length > 0) {
        setStatusMsg('Replacing existing Hero Highlights…');
        await Promise.all(
          heroPhotos.map((item) =>
            fetch('/api/delivery-highlight-delete', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ deliveryId, id: item.id }),
            }).catch(() => null),
          ),
        );
        setHighlights([]);
      }

      let uploadedCount = 0;
      let failedCount = 0;
      for (let i = 0; i < chosen.length; i += 1) {
        const item = chosen[i];
        setStatusMsg(`Shuffling from Drive ${i + 1} / ${chosen.length} (1600px WebP)…`);
        try {
          const res = await fetch(
            `/api/google-drive-file?id=${encodeURIComponent(item.id)}&variant=preview`,
            { credentials: 'same-origin' },
          );
          if (!res.ok) throw new Error('Drive preview fetch failed');
          const blob = await res.blob();
          const file = new File([blob], item.name || `drive-hero-${i + 1}.jpg`, {
            type: blob.type || item.mimeType || 'image/jpeg',
          });
          const uploaded = await uploadSingleHighlight(file);
          uploadedCount += 1;
          setHighlights((prev) => [...prev, uploaded]);
        } catch {
          failedCount += 1;
        }
      }
      window.dispatchEvent(new CustomEvent('ss:highlights-updated', { detail: { deliveryId } }));
      if (failedCount > 0) {
        setStatusMsg(`Shuffled ${uploadedCount} from Drive, ${failedCount} failed.`);
      } else {
        setStatusMsg(`Shuffled ${uploadedCount} hero ${uploadedCount === 1 ? 'photo' : 'photos'} from Drive ✓`);
      }
    } catch (err) {
      setStatusMsg(err?.message || 'Could not shuffle from Google Drive.');
    } finally {
      setUploading(false);
    }
  }

  const summaryText = loading
    ? 'Loading…'
    : heroPhotos.length
      ? `${heroPhotos.length}/${MAX_HERO_HIGHLIGHTS} Photos`
      : 'Optional';

  return (
    <section className="dd-highlights" aria-label="Hero highlights">
      <div className="dd-highlights-head">
        <p className="eyebrow">Hero Highlights</p>
        <span className={`dd-highlights-pill${heroPhotos.length ? ' is-set' : ''}`}>
          {summaryText}
        </span>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="dd-highlights-file"
        onChange={handleFilesChange}
      />

      <div className="dd-highlights-block">
        <div className="dd-highlights-subhead">
          <span>Hero Slideshow ({heroPhotos.length}/{MAX_HERO_HIGHLIGHTS})</span>
          <div className="dd-highlights-actions">
            <button
              type="button"
              className={`dd-highlights-btn${confirmDriveShuffle ? ' is-danger' : ''}`}
              disabled={uploading || loading}
              onClick={handleShuffleFromDrive}
              title={confirmDriveShuffle ? `Tap again to replace ${heroPhotos.length} Hero photos` : 'Shuffle 6 random photos from Google Drive (1600px WebP)'}
            >
              {confirmDriveShuffle ? `Replace ${heroPhotos.length} Hero?` : 'Shuffle from Drive'}
            </button>
            <button
              type="button"
              className="dd-highlights-btn"
              disabled={uploading || loading}
              onClick={openDrivePicker}
              title={isReplaceMode ? 'Pick 1–6 photos from Google Drive to replace current Hero' : 'Pick photos directly from Google Drive'}
            >
              Pick from Drive
            </button>
            {heroPhotos.length > 0 ? (
              <button
                type="button"
                className="dd-highlights-btn"
                disabled={uploading || loading || sharingStory}
                onClick={handleShareStory}
                title="Generate 9:16 Polaroid IG Story with StarShots logo"
              >
                {sharingStory ? 'Creating…' : 'Share Story'}
              </button>
            ) : null}
          </div>
        </div>
        <div className="dd-highlights-grid">
          {heroPhotos.map((item, idx) => {
            const syncState = focalStatusById[item.id] || '';
            const isDragging = draggingId === item.id;
            return (
              <div
                key={item.id}
                className={`dd-highlights-thumb is-draggable${isDragging ? ' is-dragging' : ''}`}
                onPointerDown={(e) => handleThumbPointerDown(e, item)}
                onPointerMove={(e) => handleThumbPointerMove(e, item)}
                onPointerUp={(e) => handleThumbPointerUp(e, item)}
                onPointerCancel={(e) => handleThumbPointerUp(e, item)}
                onDoubleClick={(e) => handleThumbDoubleClick(e, item)}
                title="Drag to pan framing (16:10 live preview) · Double-tap to center"
              >
                <img
                  src={item.imageUrl}
                  alt={item.filename || `Hero photo ${idx + 1}`}
                  loading="lazy"
                  draggable={false}
                  style={{ objectPosition: `${item.focalX ?? 50}% ${item.focalY ?? 50}%` }}
                />
                {syncState ? (
                  <span
                    className={`dd-highlights-sync-badge is-${syncState}`}
                    aria-label={
                      syncState === 'saving'
                        ? 'Saving framing'
                        : syncState === 'saved'
                          ? 'Framing saved'
                          : 'Save failed'
                    }
                    title={
                      syncState === 'saving'
                        ? 'Saving to cloud…'
                        : syncState === 'saved'
                          ? 'Saved to cloud'
                          : 'Could not save'
                    }
                  >
                    {syncState === 'saving' ? (
                      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path d="M5.5 14.5h9a3 3 0 0 0 .5-5.96A4.5 4.5 0 0 0 6.3 7.3 3.2 3.2 0 0 0 5.5 14.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : syncState === 'saved' ? (
                      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path d="M5.5 14.5h9a3 3 0 0 0 .5-5.96A4.5 4.5 0 0 0 6.3 7.3 3.2 3.2 0 0 0 5.5 14.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="m8 11.2 1.5 1.5 3-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path d="M10 6.5v4m0 3h.01M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                      </svg>
                    )}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="dd-highlights-thumb-remove"
                  disabled={uploading || deletingId === item.id}
                  onClick={() => handleDelete(item)}
                  aria-label={`Remove hero photo ${idx + 1}`}
                  title="Remove"
                >
                  ×
                </button>
              </div>
            );
          })}
          {remainingSlots > 0 ? (
            <button
              type="button"
              className="dd-highlights-add-tile"
              disabled={uploading || loading}
              onClick={() => fileInputRef.current?.click()}
            >
              <span>{uploading ? 'Uploading…' : '+ Add'}</span>
              <small>{remainingSlots} left</small>
            </button>
          ) : null}
        </div>
        {heroPhotos.length > 0 ? (
          <p className="dd-highlights-hint">
            16:10 live preview · Drag any photo to pan framing (auto-saves) · Double-tap to reset
          </p>
        ) : null}
      </div>

      {statusMsg ? <p className="dd-highlights-status">{statusMsg}</p> : null}

      {driveOpen && typeof document !== 'undefined' ? createPortal(
        <div
          className="dd-drive-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Pick Hero photos from Google Drive"
          onClick={() => { if (!driveLoading) setDriveOpen(false); }}
        >
          <div className="dd-drive-modal" onClick={(e) => e.stopPropagation()}>
            <div className="dd-drive-head">
              <div>
                <h3>Pick from Google Drive</h3>
                {driveStatus?.connected && driveStatus?.email ? (
                  <p className="dd-highlights-hint">Connected as {driveStatus.email}</p>
                ) : null}
              </div>
              <button
                type="button"
                className="dd-highlights-btn"
                onClick={() => setDriveOpen(false)}
              >
                Close
              </button>
            </div>

            {!driveStatus?.configured && !driveLoading ? (
              <div className="dd-drive-empty">
                <p>Google Drive OAuth secrets (`GOOGLE_DRIVE_CLIENT_ID` / `GOOGLE_DRIVE_CLIENT_SECRET`) are not set in Cloudflare yet.</p>
              </div>
            ) : driveStatus?.migrationMissing ? (
              <div className="dd-drive-empty">
                <p>Run `db-migration-part-27.sql` in Supabase SQL Editor first to enable Drive OAuth storage.</p>
              </div>
            ) : !driveStatus?.connected || driveStatus?.needsReconnect ? (
              <div className="dd-drive-empty">
                <p>
                  {driveStatus?.needsReconnect
                    ? 'Your Google Drive session expired (7-day Testing token). Reconnect in 2 seconds:'
                    : 'Connect your studio Google Drive account once to browse and import photos directly.'}
                </p>
                <a
                  className="dd-drive-connect-btn"
                  href={`/api/google-drive-auth?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                >
                  {driveStatus?.needsReconnect ? 'Reconnect Google Drive' : 'Connect Google Drive'}
                </a>
              </div>
            ) : (
              <>
                <form
                  className="dd-drive-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const q = folderQuery.trim();
                    const looksLikeUrl = /drive\.google\.com/i.test(q);
                    searchDriveFolders(looksLikeUrl ? '' : q, looksLikeUrl ? q : '');
                  }}
                >
                  <input
                    type="text"
                    value={folderQuery}
                    onChange={(e) => setFolderQuery(e.target.value)}
                    placeholder="Search folder name or paste Drive folder URL…"
                  />
                  <button type="submit" className="dd-highlights-btn" disabled={driveLoading}>
                    Find
                  </button>
                  {activeFolder ? (
                    <button
                      type="button"
                      className="dd-highlights-btn"
                      onClick={() => {
                        setActiveFolder(null);
                        setDriveFiles([]);
                        setSelectedIds([]);
                      }}
                    >
                      Folders
                    </button>
                  ) : null}
                </form>

                {driveError ? <p className="dd-highlights-status">{driveError}</p> : null}

                {!activeFolder ? (
                  <div className="dd-drive-folders">
                    {driveLoading ? (
                      <p className="dd-highlights-hint">Searching Google Drive folders…</p>
                    ) : driveFolders.length ? (
                      driveFolders.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className="dd-drive-folder-row"
                          onClick={() => loadFolderImages(f, false, '')}
                        >
                          <span>{f.name}</span>
                          <small>Open →</small>
                        </button>
                      ))
                    ) : (
                      <p className="dd-highlights-hint">No matching folders found. Try typing part of the folder name or pasting the Drive link.</p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="dd-drive-folder-bar">
                      <strong>{activeFolder.name}</strong>
                      <span>{selectedIds.length}/{pickLimit} selected{isReplaceMode ? ' · replaces current Hero' : ''}</span>
                    </div>
                    <div className="dd-drive-grid">
                      {driveFiles.map((file) => {
                        const selIdx = selectedIds.indexOf(file.id);
                        const isSelected = selIdx >= 0;
                        return (
                          <button
                            key={file.id}
                            type="button"
                            className={`dd-drive-item${isSelected ? ' is-selected' : ''}`}
                            onClick={() => toggleDriveSelection(file.id)}
                          >
                            <img
                              src={`/api/google-drive-file?id=${encodeURIComponent(file.id)}&variant=thumb`}
                              alt={file.name}
                              loading="lazy"
                            />
                            {isSelected ? <span className="dd-drive-badge">{selIdx + 1}</span> : null}
                          </button>
                        );
                      })}
                    </div>
                    {driveLoading ? <p className="dd-highlights-hint">Loading photos…</p> : null}
                    {driveNextPage && !driveLoading ? (
                      <button
                        type="button"
                        className="dd-highlights-btn"
                        onClick={() => loadFolderImages(activeFolder, true, driveNextPage)}
                      >
                        Load More
                      </button>
                    ) : null}
                    <div className="dd-drive-footer">
                      <button
                        type="button"
                        className="dd-drive-connect-btn"
                        disabled={!selectedIds.length}
                        onClick={handleImportSelectedFromDrive}
                      >
                        {isReplaceMode
                          ? `Replace Hero (${selectedIds.length || 0})`
                          : `Import ${selectedIds.length || ''} to Hero`}
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  );
}
