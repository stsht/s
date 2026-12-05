import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatPrintCopyList,
  getPrintSubmitQuotaState,
  sortPrintPhotos,
  stripFileExtension,
} from '../utils/printSelection.js';
import './PublicPrintModal.css';

function HeartIcon({ filled }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} aria-hidden="true">
      <path
        d="M12 20.4s-7.2-4.5-9.5-8.9C.7 8.1 2.7 4.5 6.4 4.5c2.1 0 3.9 1.1 5.6 3.1 1.7-2 3.5-3.1 5.6-3.1 3.7 0 5.7 3.6 3.9 7-2.3 4.4-9.5 8.9-9.5 8.9Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ dir = 'left' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={dir === 'left' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'}
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PublicPrintModal({
  open,
  onClose,
  slug,
  photos,
  setPhotos,
  printLimit,
  submittedAt,
  setSubmittedAt,
  extraPhotosUrl = '',
  onRequestExtraPhotos,
}) {
  const [viewMode, setViewMode] = useState('single');
  const [gridFilter, setGridFilter] = useState('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [saveState, setSaveState] = useState('Saved');
  const [toast, setToast] = useState('');
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [heartBurst, setHeartBurst] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomPan, setZoomPan] = useState({ x: 0, y: 0 });
  const swipeStartRef = useRef(null);
  const lastTapRef = useRef(0);
  const photoWrapRef = useRef(null);
  const zoomScaleRef = useRef(1);
  const zoomPanRef = useRef({ x: 0, y: 0 });
  const pinchStateRef = useRef(null);
  const panDragRef = useRef(null);
  const didPanRef = useRef(false);

  const sortedPhotos = useMemo(() => sortPrintPhotos(photos), [photos]);
  const selectedCount = useMemo(() => sortedPhotos.filter((p) => p.selected).length, [sortedPhotos]);
  const filteredGrid = useMemo(() => {
    if (gridFilter === 'selected') return sortedPhotos.filter((p) => p.selected);
    if (gridFilter === 'unselected') return sortedPhotos.filter((p) => !p.selected);
    return sortedPhotos;
  }, [sortedPhotos, gridFilter]);

  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, sortedPhotos.length - 1));
  const currentPhoto = sortedPhotos[safeIndex] || null;
  const quotaState = useMemo(
    () => getPrintSubmitQuotaState(selectedCount, printLimit),
    [selectedCount, printLimit],
  );

  function clampPan(nextX, nextY, scaleVal) {
    const el = photoWrapRef.current;
    if (!el || scaleVal <= 1) return { x: 0, y: 0 };
    const maxX = Math.max(0, (el.clientWidth * (scaleVal - 1)) / 2);
    const maxY = Math.max(0, (el.clientHeight * (scaleVal - 1)) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, nextX)),
      y: Math.min(maxY, Math.max(-maxY, nextY)),
    };
  }

  function applyZoom(nextScale, nextPan = null) {
    const clamped = Math.min(4, Math.max(1, Math.round(nextScale * 100) / 100));
    const resolvedPan = clamped <= 1.01
      ? { x: 0, y: 0 }
      : clampPan(
        nextPan ? nextPan.x : zoomPanRef.current.x,
        nextPan ? nextPan.y : zoomPanRef.current.y,
        clamped,
      );
    const finalScale = clamped <= 1.01 ? 1 : clamped;
    zoomScaleRef.current = finalScale;
    zoomPanRef.current = resolvedPan;
    setZoomScale(finalScale);
    setZoomPan(resolvedPan);
  }

  function resetZoom() {
    applyZoom(1, { x: 0, y: 0 });
  }

  useEffect(() => {
    resetZoom();
  }, [safeIndex, viewMode, open]);

  useEffect(() => {
    const el = photoWrapRef.current;
    if (!open || viewMode !== 'single' || !el) return undefined;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      applyZoom(zoomScaleRef.current * factor);
    };

    const onTouchStart = (e) => {
      if (e.touches.length === 2) {
        swipeStartRef.current = null;
        panDragRef.current = null;
        pinchStateRef.current = {
          dist: getTouchDist(e.touches[0], e.touches[1]),
          scale: zoomScaleRef.current,
        };
      } else if (e.touches.length === 1 && zoomScaleRef.current > 1.01) {
        swipeStartRef.current = null;
        panDragRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: zoomPanRef.current.x,
          panY: zoomPanRef.current.y,
        };
        didPanRef.current = false;
      }
    };

    const onTouchMove = (e) => {
      if (e.touches.length === 2 && pinchStateRef.current) {
        e.preventDefault();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        if (pinchStateRef.current.dist > 0) {
          applyZoom(pinchStateRef.current.scale * (dist / pinchStateRef.current.dist));
        }
      } else if (e.touches.length === 1 && panDragRef.current && zoomScaleRef.current > 1.01) {
        e.preventDefault();
        const dx = e.touches[0].clientX - panDragRef.current.x;
        const dy = e.touches[0].clientY - panDragRef.current.y;
        if (Math.hypot(dx, dy) > 4) didPanRef.current = true;
        applyZoom(zoomScaleRef.current, {
          x: panDragRef.current.panX + dx,
          y: panDragRef.current.panY + dy,
        });
      }
    };

    const onTouchEnd = (e) => {
      if (e.touches.length < 2) pinchStateRef.current = null;
      if (e.touches.length === 0) panDragRef.current = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [open, viewMode, safeIndex]);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  // Preload next 3 + previous 1 photos in browser cache for instant swiping
  useEffect(() => {
    if (!open || !sortedPhotos.length) return;
    const offsets = [1, 2, 3, -1];
    for (const off of offsets) {
      const target = sortedPhotos[safeIndex + off];
      if (target?.imageUrl) {
        const img = new Image();
        img.src = target.imageUrl;
      }
    }
  }, [open, safeIndex, sortedPhotos]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Escape') onClose();
      if (viewMode === 'single') {
        if (e.key === 'ArrowRight') setActiveIndex((i) => Math.min(sortedPhotos.length - 1, i + 1));
        if (e.key === 'ArrowLeft') setActiveIndex((i) => Math.max(0, i - 1));
        if (e.key === '0' && zoomScaleRef.current > 1.01) {
          e.preventDefault();
          resetZoom();
        }
        if ((e.key === 'p' || e.key === 'P') && currentPhoto && !submittedAt) {
          e.preventDefault();
          togglePhoto(currentPhoto);
        }
        if ((e.key === 'u' || e.key === 'U') && currentPhoto?.selected && !submittedAt) {
          e.preventDefault();
          togglePhoto(currentPhoto);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  }

  async function togglePhoto(photo) {
    if (!photo || submittedAt) return;
    const nextSelected = !photo.selected;
    if (nextSelected && printLimit && selectedCount >= Number(printLimit)) {
      showToast(`Maximum ${printLimit} photos reached.`);
      return;
    }

    setSaveState('Saving...');
    setPhotos((prev) =>
      prev.map((item) => (item.id === photo.id ? { ...item, selected: nextSelected } : item))
    );

    try {
      const res = await fetch('/api/public-print-toggle', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, photoId: photo.id, selected: nextSelected }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not save.');
      }
      setSaveState('Saved');
    } catch (err) {
      setPhotos((prev) =>
        prev.map((item) => (item.id === photo.id ? { ...item, selected: !nextSelected } : item))
      );
      setSaveState('Saved');
      showToast(err?.message || 'Could not save selection.');
    }
  }

  async function handleCopyList() {
    const text = formatPrintCopyList(sortedPhotos);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      showToast('Copy failed.');
    }
  }

  async function handleSubmit() {
    if (submitting || submittedAt) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/public-print-submit', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not submit.');
      setSubmittedAt(data.printSubmittedAt || new Date().toISOString());
      setConfirmSubmit(false);
    } catch (err) {
      showToast(err?.message || 'Could not submit.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="public-print-modal" role="dialog" aria-modal="true" aria-label="Print Selection">
      <header className="public-print-header">
        <button type="button" className="public-print-close" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
        <div className="public-print-title-wrap">
          <strong className="public-print-title">
            {selectedCount}{printLimit ? ` / ${printLimit}` : ''} Selected
          </strong>
          <span className="public-print-save-state">
            {submittedAt ? 'Submitted' : saveState}
          </span>
        </div>
        <div className="public-print-mode-switch" role="tablist" aria-label="View mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'single'}
            className={viewMode === 'single' ? 'is-active' : ''}
            onClick={() => setViewMode('single')}
          >
            Single
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'grid'}
            className={viewMode === 'grid' ? 'is-active' : ''}
            onClick={() => setViewMode('grid')}
          >
            Grid
          </button>
        </div>
      </header>

      {viewMode === 'single' && currentPhoto ? (
        <div
          className="public-print-stage"
          onTouchStart={(e) => {
            if (e.touches.length === 1 && zoomScaleRef.current <= 1.01) {
              swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
          }}
          onTouchEnd={(e) => {
            if (zoomScaleRef.current > 1.01) {
              swipeStartRef.current = null;
              return;
            }
            if (!swipeStartRef.current || e.changedTouches.length !== 1) return;
            const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
            const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
            swipeStartRef.current = null;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
              if (dx < 0) setActiveIndex((i) => Math.min(sortedPhotos.length - 1, i + 1));
              else setActiveIndex((i) => Math.max(0, i - 1));
            }
          }}
        >
          <button
            type="button"
            className="public-print-nav public-print-nav--prev"
            disabled={safeIndex === 0}
            onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
            aria-label="Previous photo"
          >
            <ChevronIcon dir="left" />
          </button>

          <div
            ref={photoWrapRef}
            className={`public-print-photo-wrap${zoomScale > 1.01 ? ' is-zoomed' : ''}`}
            onMouseDown={(e) => {
              if (zoomScaleRef.current <= 1.01 || e.button !== 0) return;
              e.preventDefault();
              const startX = e.clientX;
              const startY = e.clientY;
              const origPan = { ...zoomPanRef.current };
              didPanRef.current = false;
              const onMove = (ev) => {
                const dx = ev.clientX - startX;
                const dy = ev.clientY - startY;
                if (Math.hypot(dx, dy) > 4) didPanRef.current = true;
                applyZoom(zoomScaleRef.current, { x: origPan.x + dx, y: origPan.y + dy });
              };
              const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
              };
              window.addEventListener('mousemove', onMove);
              window.addEventListener('mouseup', onUp);
            }}
            onClick={() => {
              if (didPanRef.current) {
                didPanRef.current = false;
                return;
              }
              if (zoomScaleRef.current > 1.01) return;
              const now = Date.now();
              if (now - lastTapRef.current < 300) {
                lastTapRef.current = 0;
                if (!submittedAt && currentPhoto) {
                  if (!currentPhoto.selected) setHeartBurst((n) => n + 1);
                  togglePhoto(currentPhoto);
                }
              } else {
                lastTapRef.current = now;
              }
            }}
          >
            <img
              src={currentPhoto.imageUrl}
              alt={stripFileExtension(currentPhoto.filename)}
              className="public-print-photo"
              draggable={false}
              style={zoomScale > 1.01 ? {
                transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
              } : undefined}
            />
            {zoomScale > 1.01 ? (
              <button
                type="button"
                className="public-print-zoom-reset"
                onClick={(e) => {
                  e.stopPropagation();
                  resetZoom();
                }}
              >
                {zoomScale.toFixed(1)}× · Reset
              </button>
            ) : null}
            {heartBurst > 0 ? (
              <span key={heartBurst} className="public-print-heart-burst" aria-hidden="true">
                <HeartIcon filled />
              </span>
            ) : null}
          </div>

          <button
            type="button"
            className="public-print-nav public-print-nav--next"
            disabled={safeIndex >= sortedPhotos.length - 1}
            onClick={() => setActiveIndex((i) => Math.min(sortedPhotos.length - 1, i + 1))}
            aria-label="Next photo"
          >
            <ChevronIcon dir="right" />
          </button>

          <div className="public-print-caption-bar">
            <div className="public-print-meta">
              <span className="public-print-counter">{safeIndex + 1} of {sortedPhotos.length}</span>
              <strong className="public-print-filename">{stripFileExtension(currentPhoto.filename)}</strong>
            </div>
            <button
              type="button"
              className={`public-print-heart${currentPhoto.selected ? ' is-selected' : ''}`}
              disabled={!!submittedAt}
              onClick={() => togglePhoto(currentPhoto)}
              aria-label={currentPhoto.selected ? 'Remove selection' : 'Select for print'}
              aria-pressed={!!currentPhoto.selected}
            >
              <HeartIcon filled={!!currentPhoto.selected} />
            </button>
          </div>
        </div>
      ) : (
        <div className="public-print-grid-wrap">
          <div className="public-print-filters" role="tablist" aria-label="Filter photos">
            {[
              { key: 'all', label: `All (${sortedPhotos.length})` },
              { key: 'selected', label: `Selected (${selectedCount})` },
              { key: 'unselected', label: `Not Selected (${sortedPhotos.length - selectedCount})` },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={gridFilter === tab.key}
                className={gridFilter === tab.key ? 'is-active' : ''}
                onClick={() => setGridFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="public-print-grid">
            {filteredGrid.map((photo) => {
              const globalIdx = sortedPhotos.findIndex((p) => p.id === photo.id);
              return (
                <div key={photo.id} className={`public-print-tile${photo.selected ? ' is-selected' : ''}`}>
                  <button
                    type="button"
                    className="public-print-tile-open"
                    onClick={() => {
                      setActiveIndex(globalIdx >= 0 ? globalIdx : 0);
                      setViewMode('single');
                    }}
                  >
                    <img src={photo.imageUrl} alt={stripFileExtension(photo.filename)} loading="lazy" />
                  </button>
                  <button
                    type="button"
                    className={`public-print-tile-heart${photo.selected ? ' is-selected' : ''}`}
                    disabled={!!submittedAt}
                    onClick={() => togglePhoto(photo)}
                    aria-label={photo.selected ? 'Remove selection' : 'Select for print'}
                  >
                    <HeartIcon filled={!!photo.selected} />
                  </button>
                  <span className="public-print-tile-name">{stripFileExtension(photo.filename)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {toast ? <div className="public-print-toast" role="status">{toast}</div> : null}

      <footer className="public-print-footer">
        <div className="public-print-footer-left">
          <button
            type="button"
            className="public-print-btn public-print-btn--ghost"
            disabled={!selectedCount}
            onClick={handleCopyList}
          >
            {copied ? 'Copied List' : 'Copy List'}
          </button>
          {extraPhotosUrl ? (
            <a
              className="public-print-btn public-print-btn--ghost public-print-btn--extra"
              href={extraPhotosUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onRequestExtraPhotos}
            >
              Request Extra Photos
            </a>
          ) : null}
        </div>
        {!submittedAt ? (
          <button
            type="button"
            className="public-print-btn public-print-btn--primary"
            disabled={!selectedCount || submitting}
            onClick={() => setConfirmSubmit(true)}
          >
            Submit Selection
          </button>
        ) : (
          <span className="public-print-submitted-pill">Selection Submitted</span>
        )}
      </footer>

      {confirmSubmit ? (
        <div className="public-print-confirm-overlay" role="dialog" aria-modal="true">
          <div className="public-print-confirm-card">
            <h3>Submit {selectedCount} {selectedCount === 1 ? 'photo' : 'photos'} for print?</h3>
            {quotaState.isUnderQuota ? (
              <div className="public-print-quota-nudge" role="note">
                <strong>
                  You still have {quotaState.remaining} {quotaState.remaining === 1 ? 'slot' : 'slots'} left
                </strong>
                <span>
                  You&apos;ve picked {quotaState.selected} of {quotaState.limit} included photos. You can keep picking or submit now.
                </span>
              </div>
            ) : null}
            <p>Once submitted, your selection is locked so our team can start preparing your prints.</p>
            <div className="public-print-confirm-actions">
              <button
                type="button"
                className="public-print-btn public-print-btn--ghost"
                onClick={() => setConfirmSubmit(false)}
                disabled={submitting}
              >
                {quotaState.isUnderQuota ? 'Keep Picking' : 'Cancel'}
              </button>
              <button
                type="button"
                className="public-print-btn public-print-btn--primary"
                onClick={handleSubmit}
                disabled={submitting}
              >
                {submitting ? 'Submitting...' : (quotaState.isUnderQuota ? 'Submit Anyway' : 'Confirm Submit')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}