import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildZipArchive } from '../../utils/cullMedia.js';
import { chunkGalleryDownloadParts } from '../../utils/googleDrive.js';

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
  const [partsOpen, setPartsOpen] = useState(false);
  const [zipState, setZipState] = useState(null); // { label, done, total } | null
  const [zipError, setZipError] = useState('');
  const cancelRef = useRef(false);
  const preloadedRef = useRef(new Map());
  const touchStartRef = useRef(null);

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

  if (!open || typeof document === 'undefined') return null;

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

  function renderPhotoCard(photo, idx) {
    const isSelected = selectedIds.has(photo.id);
    const cardRatio = viewMode === 'natural' && photo.width > 0 && photo.height > 0
      ? { aspectRatio: `${photo.width} / ${photo.height}` }
      : undefined;
    return (
      <div
        key={photo.id}
        className={`pg-drive-card pg-drive-card--${viewMode}${isSelected ? ' is-selected' : ''}`}
        style={cardRatio}
      >
        <button
          type="button"
          className="pg-drive-thumb-btn"
          onClick={() => {
            setSlideDir('none');
            setDragOffsetX(0);
            setLightboxIdx(idx);
          }}
          aria-label={`View ${photo.name}`}
        >
          <img
            src={photo.thumbUrl}
            alt={photo.name}
            loading="lazy"
            decoding="async"
          />
        </button>
        <button
          type="button"
          className={`pg-drive-check${isSelected ? ' is-checked' : ''}`}
          onClick={() => toggleSelect(photo.id)}
          aria-label={isSelected ? `Deselect ${photo.name}` : `Select ${photo.name}`}
        >
          {isSelected ? '✓' : ''}
        </button>
        <a
          className="pg-drive-dl-icon"
          href={photo.downloadUrl}
          download={photo.name}
          aria-label={`Download ${photo.name}`}
          title="Download original photo"
          onClick={(e) => e.stopPropagation()}
        >
          ↓
        </a>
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
          <div className="pg-drive-title-wrap">
            <strong>{folderLabel || 'Photo Gallery'}</strong>
            <span>
              {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
              {selectedIds.size > 0 ? ` · ${selectedIds.size} selected` : ''}
            </span>
          </div>
          <div className="pg-drive-actions">
            {photos.length > 0 && (
              <>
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
                <div className="pg-drive-seg" role="group" aria-label="Grid size">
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
              </>
            )}
            {selectedIds.size > 0 ? (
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
                  className="pg-drive-btn pg-drive-btn--primary"
                  disabled={Boolean(zipState)}
                  onClick={() => downloadAsZip(
                    selectedPhotos,
                    `${safeBase}-Selected.zip`,
                    `Selected (${selectedPhotos.length})`,
                  )}
                >
                  Download Selected ({selectedPhotos.length})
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
                {downloadParts.length > 1 ? `Download All (${downloadParts.length} Parts)` : 'Download All'}
              </button>
            )}
            <button
              type="button"
              className="pg-drive-close"
              onClick={onClose}
              disabled={Boolean(zipState)}
              aria-label="Close gallery"
            >
              ×
            </button>
          </div>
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

        <div className="pg-drive-grid-scroll">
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
