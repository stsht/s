import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildZipArchive } from '../../utils/cullMedia.js';
import { chunkGalleryDownloadParts } from '../../utils/googleDrive.js';
import { shareOrDownloadStoryPolaroid } from '../../utils/storyPolaroid.js';

function formatMb(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(n / (1024 * 1024)))} MB`;
}

function sanitizeZipFilename(raw) {
  return String(raw || 'StarShots-Gallery')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'StarShots-Gallery';
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function getColumnCount(width, density) {
  if (width <= 560) {
    if (density === 's') return 3;
    if (density === 'l') return 1;
    return 2;
  }
  if (width <= 1024) {
    if (density === 's') return 4;
    if (density === 'l') return 2;
    return 3;
  }
  if (density === 's') return 6;
  if (density === 'l') return 3;
  return 4;
}

export function DriveGalleryModal({
  open,
  onClose,
  photos = [],
  folderLabel = 'StarShots Gallery',
}) {
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [viewMode, setViewMode] = useState('square'); // 'square' | 'natural'
  const [gridDensity, setGridDensity] = useState('m'); // 's' | 'm' | 'l'
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1200));
  const [lightboxIdx, setLightboxIdx] = useState(-1);
  const [slideDir, setSlideDir] = useState('none'); // 'none' | 'next' | 'prev'
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [activeReadyUrl, setActiveReadyUrl] = useState('');
  const [storyBusy, setStoryBusy] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const [zipState, setZipState] = useState(null); // { label, done, total } | null
  const [zipError, setZipError] = useState('');
  const cancelRef = useRef(false);
  const preloadedRef = useRef(new Map());
  const touchStartRef = useRef(null);
  const gridScrollRef = useRef(null);
  const dragSelectRef = useRef({
    active: false,
    mode: true, // true = select, false = deselect
    anchorIdx: -1,
    lastIdx: -1,
    baseSelected: new Set(),
    timer: null,
    startX: 0,
    startY: 0,
    suppressClickUntil: 0,
  });
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [isDragSelecting, setIsDragSelecting] = useState(false);

  const downloadParts = useMemo(() => chunkGalleryDownloadParts(photos, 80, 350 * 1024 * 1024), [photos]);
  const selectedPhotos = useMemo(
    () => photos.filter((p) => selectedIds.has(p.id)),
    [photos, selectedIds],
  );
  const activeLightboxPhoto = lightboxIdx >= 0 && lightboxIdx < photos.length ? photos[lightboxIdx] : null;
  const colCount = useMemo(() => getColumnCount(viewportWidth, gridDensity), [viewportWidth, gridDensity]);

  const naturalColumns = useMemo(() => {
    if (viewMode !== 'natural') return [];
    const cols = Array.from({ length: colCount }, () => []);
    photos.forEach((photo, idx) => {
      cols[idx % colCount].push({ photo, idx });
    });
    return cols;
  }, [photos, viewMode, colCount]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const navigateLightbox = useCallback((nextIndex, dir) => {
    setLightboxIdx((prev) => {
      if (nextIndex < 0 || nextIndex >= photos.length || nextIndex === prev) return prev;
      setSlideDir(dir || (nextIndex > prev ? 'next' : 'prev'));
      setDragOffsetX(0);
      return nextIndex;
    });
  }, [photos.length]);

  const activePreviewUrl = activeLightboxPhoto?.previewUrl || '';
  const isActivePreviewReady = Boolean(
    activePreviewUrl
    && (activeReadyUrl === activePreviewUrl || preloadedRef.current.get(activePreviewUrl)?.complete),
  );

  // Active-first preloading: wait until the active photo finishes loading before preloading neighbors
  useEffect(() => {
    if (!open || lightboxIdx < 0 || !photos.length || !isActivePreviewReady) return undefined;
    const cache = preloadedRef.current;
    const offsets = [1, 2, -1, 3, 4, 5, -2];
    const timer = setTimeout(() => {
      for (const offset of offsets) {
        const target = photos[lightboxIdx + offset];
        const url = target?.previewUrl;
        if (!url || cache.has(url)) continue;
        if (cache.size >= 120) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey) cache.delete(oldestKey);
        }
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        cache.set(url, img);
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [open, lightboxIdx, photos, isActivePreviewReady]);

  useEffect(() => {
    if (!open) {
      setLightboxIdx(-1);
      setSlideDir('none');
      setDragOffsetX(0);
      setPartsOpen(false);
      setZipError('');
      return undefined;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        if (lightboxIdx >= 0) {
          setLightboxIdx(-1);
          setSlideDir('none');
        } else if (!zipState) {
          onClose?.();
        }
      } else if (lightboxIdx >= 0 && e.key === 'ArrowLeft') {
        navigateLightbox(Math.max(0, lightboxIdx - 1), 'prev');
      } else if (lightboxIdx >= 0 && e.key === 'ArrowRight') {
        navigateLightbox(Math.min(photos.length - 1, lightboxIdx + 1), 'next');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, lightboxIdx, photos.length, zipState, onClose, navigateLightbox]);

  function toggleSelect(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function downloadAsZip(targetPhotos, zipFilename, label) {
    if (!targetPhotos.length || zipState) return;
    if (targetPhotos.length === 1) {
      const a = document.createElement('a');
      a.href = targetPhotos[0].downloadUrl;
      a.download = targetPhotos[0].name || 'photo.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    cancelRef.current = false;
    setZipError('');
    setZipState({ label, done: 0, total: targetPhotos.length });

    try {
      const entries = new Array(targetPhotos.length);
      const usedNames = new Set();
      let cursor = 0;
      let done = 0;
      const concurrency = 4;

      const worker = async () => {
        while (cursor < targetPhotos.length && !cancelRef.current) {
          const idx = cursor;
          cursor += 1;
          const item = targetPhotos[idx];
          const res = await fetch(item.downloadUrl, { credentials: 'same-origin' });
          if (!res.ok) {
            throw new Error(`Could not download ${item.name} (HTTP ${res.status}).`);
          }
          const buf = new Uint8Array(await res.arrayBuffer());
          let name = String(item.name || `photo-${idx + 1}.jpg`);
          if (usedNames.has(name.toLowerCase())) {
            const dot = name.lastIndexOf('.');
            const base = dot > 0 ? name.slice(0, dot) : name;
            const ext = dot > 0 ? name.slice(dot) : '.jpg';
            name = `${base}-${idx + 1}${ext}`;
          }
          usedNames.add(name.toLowerCase());
          entries[idx] = { name, content: buf };
          done += 1;
          setZipState({ label, done, total: targetPhotos.length });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, targetPhotos.length) }, () => worker()),
      );

      if (cancelRef.current) return;
      const zipBlob = buildZipArchive(entries.filter(Boolean));
      triggerBlobDownload(zipBlob, zipFilename);
    } catch (err) {
      if (!cancelRef.current) {
        setZipError(err?.message || 'Download failed. Please try again.');
      }
    } finally {
      setZipState(null);
    }
  }

  const setPhotoSelected = useCallback((id, shouldSelect) => {
    setSelectedIds((prev) => {
      const has = prev.has(id);
      if (shouldSelect === has) return prev;
      const next = new Set(prev);
      if (shouldSelect) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const clearDragHoldTimer = useCallback(() => {
    const ds = dragSelectRef.current;
    if (ds.timer) {
      clearTimeout(ds.timer);
      ds.timer = null;
    }
  }, []);

  const applyDragRange = useCallback((currentIdx) => {
    const ds = dragSelectRef.current;
    const list = photosRef.current;
    if (!ds.active || ds.anchorIdx < 0 || currentIdx < 0 || currentIdx >= list.length) return;
    if (currentIdx === ds.lastIdx) return;
    ds.lastIdx = currentIdx;
    const lo = Math.min(ds.anchorIdx, currentIdx);
    const hi = Math.max(ds.anchorIdx, currentIdx);
    const next = new Set(ds.baseSelected);
    for (let i = lo; i <= hi; i += 1) {
      const id = list[i]?.id;
      if (!id) continue;
      if (ds.mode) next.add(id);
      else next.delete(id);
    }
    setSelectedIds(next);
  }, []);

  const endDragSelect = useCallback(() => {
    const ds = dragSelectRef.current;
    clearDragHoldTimer();
    if (ds.active) {
      ds.active = false;
      ds.anchorIdx = -1;
      ds.lastIdx = -1;
      ds.baseSelected = new Set();
      ds.suppressClickUntil = Date.now() + 350;
      setIsDragSelecting(false);
    }
  }, [clearDragHoldTimer]);

  // Attach non-passive touchmove on grid container so drag-select smoothly prevents scroll only while active
  useEffect(() => {
    if (!open) return undefined;
    const el = gridScrollRef.current;
    if (!el) return undefined;

    function handleTouchMove(e) {
      const ds = dragSelectRef.current;
      const touch = e.touches?.[0];
      if (!touch) return;

      if (!ds.active) {
        if (ds.timer) {
          const dx = Math.abs(touch.clientX - ds.startX);
          const dy = Math.abs(touch.clientY - ds.startY);
          if (dx > 10 || dy > 10) {
            clearDragHoldTimer();
          }
        }
        return;
      }

      e.preventDefault();
      const target = document.elementFromPoint(touch.clientX, touch.clientY);
      const card = target?.closest?.('[data-drive-photo-idx]');
      const rawIdx = card?.getAttribute?.('data-drive-photo-idx');
      if (rawIdx !== null && rawIdx !== undefined && rawIdx !== '') {
        const parsed = Number(rawIdx);
        if (Number.isInteger(parsed)) {
          applyDragRange(parsed);
        }
      }

      // Gentle edge auto-scroll while drag-selecting
      const rect = el.getBoundingClientRect();
      if (touch.clientY > rect.bottom - 56) {
        el.scrollTop += 14;
      } else if (touch.clientY < rect.top + 56) {
        el.scrollTop -= 14;
      }
    }

    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', endDragSelect);
    window.addEventListener('touchcancel', endDragSelect);
    return () => {
      el.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', endDragSelect);
      window.removeEventListener('touchcancel', endDragSelect);
      clearDragHoldTimer();
    };
  }, [open, applyDragRange, endDragSelect, clearDragHoldTimer]);

  if (!open || typeof document === 'undefined') return null;

  function handleCardTouchStart(photoId, idx, e) {
    if (zipState || e.touches?.length !== 1) return;
    const touch = e.touches[0];
    const ds = dragSelectRef.current;
    clearDragHoldTimer();
    ds.startX = touch.clientX;
    ds.startY = touch.clientY;
    ds.timer = setTimeout(() => {
      ds.timer = null;
      ds.active = true;
      const currentSelected = selectedIdsRef.current;
      ds.baseSelected = new Set(currentSelected);
      ds.mode = !currentSelected.has(photoId);
      ds.anchorIdx = idx;
      ds.lastIdx = -1;
      setIsDragSelecting(true);
      applyDragRange(idx);
      try { navigator.vibrate?.(16); } catch {}
    }, 280);
  }

  const selectionMode = selectedIds.size > 0;

  function renderPhotoCard(photo, idx) {
    const isSelected = selectedIds.has(photo.id);
    const cardRatio = viewMode === 'natural' && photo.width > 0 && photo.height > 0
      ? { aspectRatio: `${photo.width} / ${photo.height}` }
      : undefined;
    return (
      <div
        key={photo.id}
        data-drive-photo-id={photo.id}
        data-drive-photo-idx={idx}
        className={`pg-drive-card pg-drive-card--${viewMode}${isSelected ? ' is-selected' : ''}${selectionMode ? ' is-selecting' : ''}`}
        style={cardRatio}
        onTouchStart={(e) => handleCardTouchStart(photo.id, idx, e)}
        onContextMenu={(e) => {
          if (dragSelectRef.current.active || isDragSelecting) e.preventDefault();
        }}
      >
        <button
          type="button"
          className="pg-drive-thumb-btn"
          onClick={() => {
            if (Date.now() < dragSelectRef.current.suppressClickUntil) return;
            if (selectionMode) {
              toggleSelect(photo.id);
              return;
            }
            setSlideDir('none');
            setDragOffsetX(0);
            setLightboxIdx(idx);
          }}
          aria-label={selectionMode ? (isSelected ? `Deselect ${photo.name}` : `Select ${photo.name}`) : `View ${photo.name}`}
        >
          <img
            src={photo.thumbUrl}
            alt={photo.name}
            loading="lazy"
            decoding="async"
            draggable={false}
          />
        </button>
        <button
          type="button"
          className={`pg-drive-check${isSelected ? ' is-checked' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            if (Date.now() < dragSelectRef.current.suppressClickUntil) return;
            toggleSelect(photo.id);
          }}
          aria-label={isSelected ? `Deselect ${photo.name}` : `Select ${photo.name}`}
        >
          {isSelected ? (
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M3.5 8.2L6.6 11.3L12.5 5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </button>
        {!selectionMode ? (
          <a
            className="pg-drive-dl-icon"
            href={photo.downloadUrl}
            download={photo.name}
            aria-label={`Download ${photo.name}`}
            title="Download original photo"
            onClick={(e) => e.stopPropagation()}
          >
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M8 2.5v7.8M4.8 7.5L8 10.7l3.2-3.2M3 13h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        ) : null}
      </div>
    );
  }

  const safeBase = sanitizeZipFilename(folderLabel);

  return createPortal(
    <div
      className="pg-drive-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={folderLabel || 'Photo Gallery'}
    >
      <div className="pg-drive-shell">
        <header className="pg-drive-header">
          <div className="pg-drive-header-top">
            <div className="pg-drive-title-wrap">
              <strong>{folderLabel || 'Photo Gallery'}</strong>
              <span>
                {selectionMode ? (
                  <>
                    <b className="pg-drive-sel-count">{selectedIds.size} selected</b>
                    {' · Tap photos or hold & drag'}
                  </>
                ) : (
                  `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`
                )}
              </span>
            </div>
            <button
              type="button"
              className="pg-drive-close"
              onClick={onClose}
              disabled={Boolean(zipState)}
              aria-label="Close gallery"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {photos.length > 0 && (
            <div className="pg-drive-toolbar">
              <div className="pg-drive-toolbar-group">
                <div className="pg-drive-seg" role="group" aria-label="Thumbnail crop style">
                  <button
                    type="button"
                    className={viewMode === 'square' ? 'is-active' : ''}
                    onClick={() => setViewMode('square')}
                  >
                    Square
                  </button>
                  <button
                    type="button"
                    className={viewMode === 'natural' ? 'is-active' : ''}
                    onClick={() => setViewMode('natural')}
                  >
                    Natural
                  </button>
                </div>
                <div className="pg-drive-seg pg-drive-seg--density" role="group" aria-label="Grid size">
                  <button
                    type="button"
                    className={gridDensity === 's' ? 'is-active' : ''}
                    onClick={() => setGridDensity('s')}
                    title="Compact grid"
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={gridDensity === 'm' ? 'is-active' : ''}
                    onClick={() => setGridDensity('m')}
                    title="Standard grid"
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={gridDensity === 'l' ? 'is-active' : ''}
                    onClick={() => setGridDensity('l')}
                    title="Large grid"
                  >
                    L
                  </button>
                </div>
              </div>

              <div className="pg-drive-toolbar-group pg-drive-toolbar-right">
                <button
                  type="button"
                  className="pg-drive-btn pg-drive-btn--ghost"
                  disabled={Boolean(zipState)}
                  onClick={() => {
                    if (selectedIds.size === photos.length) {
                      setSelectedIds(new Set());
                    } else {
                      setSelectedIds(new Set(photos.map((p) => p.id)));
                    }
                  }}
                >
                  {selectedIds.size === photos.length ? 'Deselect All' : 'Select All'}
                </button>
                {selectionMode ? (
                  <>
                    <button
                      type="button"
                      className="pg-drive-btn pg-drive-btn--ghost"
                      onClick={() => setSelectedIds(new Set())}
                      disabled={Boolean(zipState)}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      className="pg-drive-btn pg-drive-btn--accent"
                      disabled={Boolean(zipState)}
                      onClick={() => downloadAsZip(
                        selectedPhotos,
                        `${safeBase}-Selected.zip`,
                        `Selected (${selectedPhotos.length})`,
                      )}
                    >
                      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M8 2.5v7.5M5 7.2L8 10.2l3-3M3 12.8h10" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>Download ({selectedPhotos.length})</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="pg-drive-btn pg-drive-btn--primary"
                    disabled={Boolean(zipState) || photos.length === 0}
                    onClick={() => {
                      if (downloadParts.length <= 1) {
                        downloadAsZip(photos, `${safeBase}.zip`, 'All Photos');
                      } else {
                        setPartsOpen((v) => !v);
                      }
                    }}
                  >
                    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M8 2.5v7.5M5 7.2L8 10.2l3-3M3 12.8h10" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>
                      {downloadParts.length > 1 ? `Download All · ${downloadParts.length} Parts` : 'Download All'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </header>

        {partsOpen && downloadParts.length > 1 && (
          <div className="pg-drive-parts-bar">
            <p className="pg-drive-parts-note">
              Large gallery split into {downloadParts.length} mobile-safe ZIP files (original quality):
            </p>
            <div className="pg-drive-parts-list">
              {downloadParts.map((part) => (
                <button
                  key={part.partNumber}
                  type="button"
                  className="pg-drive-part-btn"
                  disabled={Boolean(zipState)}
                  onClick={() => downloadAsZip(
                    part.photos,
                    `${safeBase}-Part-${part.partNumber}-of-${part.totalParts}.zip`,
                    `Part ${part.partNumber}/${part.totalParts}`,
                  )}
                >
                  <strong>Part {part.partNumber}</strong>
                  <span>
                    #{part.startIndex}–{part.endIndex}
                    {part.totalBytes ? ` · ~${formatMb(part.totalBytes)}` : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {zipState && (
          <div className="pg-drive-progress-bar" role="status" aria-live="polite">
            <div className="pg-drive-progress-copy">
              <span>Preparing {zipState.label} ZIP: {zipState.done} / {zipState.total} photos…</span>
              <button
                type="button"
                className="pg-drive-btn pg-drive-btn--ghost"
                onClick={() => {
                  cancelRef.current = true;
                  setZipState(null);
                }}
              >
                Cancel
              </button>
            </div>
            <div className="pg-drive-progress-track">
              <span style={{ width: `${Math.round((zipState.done / Math.max(1, zipState.total)) * 100)}%` }} />
            </div>
          </div>
        )}

        {zipError && <div className="pg-drive-error">{zipError}</div>}

        <div ref={gridScrollRef} className={`pg-drive-grid-scroll${isDragSelecting ? ' is-drag-selecting' : ''}`}>
          {viewMode === 'square' ? (
            <div
              className="pg-drive-grid pg-drive-grid--square"
              style={{ '--pg-cols': colCount }}
            >
              {photos.map((photo, idx) => renderPhotoCard(photo, idx))}
            </div>
          ) : (
            <div className="pg-drive-masonry">
              {naturalColumns.map((col, colIdx) => (
                <div key={colIdx} className="pg-drive-masonry-col">
                  {col.map(({ photo, idx }) => renderPhotoCard(photo, idx))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {activeLightboxPhoto && (
        <div
          className="pg-drive-lightbox"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setLightboxIdx(-1);
              setSlideDir('none');
            }
          }}
        >
          <div className="pg-drive-lb-top">
            <span className="pg-drive-lb-counter">
              {lightboxIdx + 1} / {photos.length} · {activeLightboxPhoto.name}
            </span>
            <div className="pg-drive-lb-actions">
              <button
                type="button"
                className={`pg-drive-btn ${selectedIds.has(activeLightboxPhoto.id) ? 'pg-drive-btn--primary' : 'pg-drive-btn--ghost'}`}
                onClick={() => toggleSelect(activeLightboxPhoto.id)}
              >
                {selectedIds.has(activeLightboxPhoto.id) ? '✓ Selected' : 'Select'}
              </button>
              <button
                type="button"
                className="pg-drive-btn pg-drive-btn--ghost"
                disabled={storyBusy}
                onClick={async () => {
                  if (storyBusy || !activeLightboxPhoto?.previewUrl) return;
                  setStoryBusy(true);
                  try {
                    await shareOrDownloadStoryPolaroid({
                      photos: [{ imageUrl: activeLightboxPhoto.previewUrl }],
                      name: folderLabel,
                      mode: 'single',
                    });
                  } catch {
                    // Ignore transient failure
                  } finally {
                    setStoryBusy(false);
                  }
                }}
                title="Create 9:16 Polaroid IG Story from this photo"
              >
                {storyBusy ? 'Creating…' : 'Story'}
              </button>
              <a
                className="pg-drive-btn pg-drive-btn--primary"
                href={activeLightboxPhoto.downloadUrl}
                download={activeLightboxPhoto.name}
              >
                Download Original
              </a>
              <button
                type="button"
                className="pg-drive-close"
                onClick={() => {
                  setLightboxIdx(-1);
                  setSlideDir('none');
                }}
                aria-label="Close photo"
              >
                ×
              </button>
            </div>
          </div>
          <div
            className="pg-drive-lb-stage"
            onTouchStart={(e) => {
              const t = e.touches?.[0];
              touchStartRef.current = t ? { x: t.clientX, y: t.clientY } : null;
              setDragOffsetX(0);
            }}
            onTouchMove={(e) => {
              const start = touchStartRef.current;
              const t = e.touches?.[0];
              if (!start || !t) return;
              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
                setDragOffsetX(Math.max(-140, Math.min(140, dx)));
              }
            }}
            onTouchEnd={(e) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              const t = e.changedTouches?.[0];
              setDragOffsetX(0);
              if (!start || !t) return;
              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) <= Math.abs(dy)) return;
              if (dx <= -48 && lightboxIdx < photos.length - 1) {
                navigateLightbox(lightboxIdx + 1, 'next');
              } else if (dx >= 48 && lightboxIdx > 0) {
                navigateLightbox(lightboxIdx - 1, 'prev');
              }
            }}
          >
            {lightboxIdx > 0 && (
              <button
                type="button"
                className="pg-drive-lb-nav is-prev"
                onClick={() => navigateLightbox(lightboxIdx - 1, 'prev')}
                aria-label="Previous photo"
              >
                ‹
              </button>
            )}
            <div
              key={activeLightboxPhoto.id}
              className={`pg-drive-lb-frame${slideDir === 'next' ? ' is-slide-next' : (slideDir === 'prev' ? ' is-slide-prev' : '')}`}
              style={dragOffsetX ? { transform: `translate3d(${dragOffsetX}px, 0, 0)`, transition: 'none' } : undefined}
            >
              {activeLightboxPhoto.thumbUrl && !isActivePreviewReady && (
                <img
                  className="pg-drive-lb-img pg-drive-lb-img--thumb"
                  src={activeLightboxPhoto.thumbUrl}
                  alt=""
                  aria-hidden="true"
                />
              )}
              <img
                className={`pg-drive-lb-img pg-drive-lb-img--hd${isActivePreviewReady ? ' is-ready' : ''}`}
                src={activeLightboxPhoto.previewUrl}
                alt={activeLightboxPhoto.name}
                fetchPriority="high"
                decoding="async"
                onLoad={(e) => {
                  const url = activeLightboxPhoto.previewUrl;
                  if (url) {
                    preloadedRef.current.set(url, e.currentTarget);
                    setActiveReadyUrl(url);
                  }
                }}
              />
            </div>
            {lightboxIdx < photos.length - 1 && (
              <button
                type="button"
                className="pg-drive-lb-nav is-next"
                onClick={() => navigateLightbox(lightboxIdx + 1, 'next')}
                aria-label="Next photo"
              >
                ›
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
