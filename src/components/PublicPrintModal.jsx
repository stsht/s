import { useEffect, useMemo, useRef, useState } from 'react';
import {
  clampComparePair,
  formatPrintCopyList,
  getPrintSubmitQuotaState,
  pickCompareSlotIndex,
  resolveInitialComparePair,
  sortPrintPhotos,
  stepCompareIndex,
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

function SwapIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7 7h11m0 0-3-3m3 3-3 3M17 17H6m0 0 3-3m-3 3 3 3"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ZoomIcon({ zoomed = false }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.9" />
      <path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <path
        d={zoomed ? 'M8.5 11h5' : 'M11 8.5v5M8.5 11h5'}
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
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
  extraRequestBusy = false,
  extraRequestSent = false,
  onRequestExtraPhotos,
}) {
  const [viewMode, setViewMode] = useState('single');
  const [gridFilter, setGridFilter] = useState('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [comparePair, setComparePair] = useState([0, 1]);
  const [activeCompareSlot, setActiveCompareSlot] = useState(0);
  const [comparePickerSlot, setComparePickerSlot] = useState(null);
  const [comparePickerFilter, setComparePickerFilter] = useState('all');
  const [compareHeartBurst, setCompareHeartBurst] = useState({ slot: -1, seq: 0 });
  const [compareZoom, setCompareZoom] = useState(1);
  const [comparePan, setComparePan] = useState({ x: 0, y: 0 });
  const [saveState, setSaveState] = useState('Saved');
  const [toast, setToast] = useState('');
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [heartBurst, setHeartBurst] = useState(0);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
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

  const comparePaneRefs = useRef([null, null]);
  const compareZoomRef = useRef(1);
  const comparePanRef = useRef({ x: 0, y: 0 });
  const comparePinchRef = useRef(null);
  const comparePanDragRef = useRef(null);
  const compareDidPanRef = useRef(false);
  const compareSwipeRefs = useRef([null, null]);
  const compareLastTapRef = useRef({ slot: -1, time: 0 });

  const sortedPhotos = useMemo(() => sortPrintPhotos(photos), [photos]);
  const canCompare = sortedPhotos.length >= 2;
  const resolvedViewMode = viewMode === 'compare' && !canCompare ? 'single' : viewMode;
  const selectedCount = useMemo(() => sortedPhotos.filter((p) => p.selected).length, [sortedPhotos]);
  const filteredGrid = useMemo(() => {
    if (gridFilter === 'selected') return sortedPhotos.filter((p) => p.selected);
    if (gridFilter === 'unselected') return sortedPhotos.filter((p) => !p.selected);
    return sortedPhotos;
  }, [sortedPhotos, gridFilter]);
  const filteredComparePicker = useMemo(() => {
    if (comparePickerFilter === 'selected') return sortedPhotos.filter((p) => p.selected);
    return sortedPhotos;
  }, [sortedPhotos, comparePickerFilter]);

  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, sortedPhotos.length - 1));
  const currentPhoto = sortedPhotos[safeIndex] || null;
  const safeComparePair = useMemo(
    () => clampComparePair(comparePair, sortedPhotos.length),
    [comparePair, sortedPhotos.length],
  );
  const comparePhotos = useMemo(
    () => [sortedPhotos[safeComparePair[0]] || null, sortedPhotos[safeComparePair[1]] || null],
    [sortedPhotos, safeComparePair],
  );
  const quotaState = useMemo(
    () => getPrintSubmitQuotaState(selectedCount, printLimit),
    [selectedCount, printLimit],
  );

  function clampPan(nextX, nextY, scaleVal, containerEl = photoWrapRef.current) {
    if (!containerEl || scaleVal <= 1) return { x: 0, y: 0 };
    const maxX = Math.max(0, (containerEl.clientWidth * (scaleVal - 1)) / 2);
    const maxY = Math.max(0, (containerEl.clientHeight * (scaleVal - 1)) / 2);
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

  function applyCompareZoom(nextScale, nextPan = null) {
    const clamped = Math.min(4, Math.max(1, Math.round(nextScale * 100) / 100));
    const refEl = comparePaneRefs.current[0] || comparePaneRefs.current[1];
    const resolvedPan = clamped <= 1.01
      ? { x: 0, y: 0 }
      : clampPan(
        nextPan ? nextPan.x : comparePanRef.current.x,
        nextPan ? nextPan.y : comparePanRef.current.y,
        clamped,
        refEl,
      );
    const finalScale = clamped <= 1.01 ? 1 : clamped;
    compareZoomRef.current = finalScale;
    comparePanRef.current = resolvedPan;
    setCompareZoom(finalScale);
    setComparePan(resolvedPan);
  }

  function resetCompareZoom() {
    applyCompareZoom(1, { x: 0, y: 0 });
  }

  function enterCompareMode() {
    if (!canCompare) return;
    setComparePair(resolveInitialComparePair(sortedPhotos.length, safeIndex));
    setActiveCompareSlot(0);
    setComparePickerSlot(null);
    resetCompareZoom();
    setViewMode('compare');
  }

  function stepComparePane(slot, delta) {
    if (!canCompare) return;
    setActiveCompareSlot(slot);
    setComparePair((prev) => {
      const [left, right] = clampComparePair(prev, sortedPhotos.length);
      if (slot === 0) {
        return [stepCompareIndex(left, delta, sortedPhotos.length, right), right];
      }
      return [left, stepCompareIndex(right, delta, sortedPhotos.length, left)];
    });
  }

  function swapComparePanes() {
    if (!canCompare) return;
    setComparePair((prev) => {
      const [left, right] = clampComparePair(prev, sortedPhotos.length);
      return [right, left];
    });
  }

  useEffect(() => {
    resetZoom();
    setSwipeOffsetX(0);
    setIsSwiping(false);
  }, [safeIndex, resolvedViewMode, open]);

  useEffect(() => {
    resetCompareZoom();
    setComparePickerSlot(null);
  }, [resolvedViewMode, open]);

  useEffect(() => {
    const el = photoWrapRef.current;
    if (!open || resolvedViewMode !== 'single' || !el) return undefined;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      applyZoom(zoomScaleRef.current * factor);
    };

    const onTouchStart = (e) => {
      if (e.touches.length === 2) {
        swipeStartRef.current = null;
        setIsSwiping(false);
        setSwipeOffsetX(0);
        panDragRef.current = null;
        pinchStateRef.current = {
          dist: getTouchDist(e.touches[0], e.touches[1]),
          scale: zoomScaleRef.current,
        };
      } else if (e.touches.length === 1 && zoomScaleRef.current > 1.01) {
        swipeStartRef.current = null;
        setIsSwiping(false);
        setSwipeOffsetX(0);
        panDragRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: zoomPanRef.current.x,
          panY: zoomPanRef.current.y,
        };
        didPanRef.current = false;
      } else if (e.touches.length === 1 && zoomScaleRef.current <= 1.01) {
        swipeStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          axis: null,
          lastDx: 0,
        };
        setIsSwiping(true);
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
      } else if (e.touches.length === 1 && swipeStartRef.current && zoomScaleRef.current <= 1.01) {
        const dx = e.touches[0].clientX - swipeStartRef.current.x;
        const dy = e.touches[0].clientY - swipeStartRef.current.y;
        if (!swipeStartRef.current.axis && Math.hypot(dx, dy) > 8) {
          swipeStartRef.current.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'x' : 'y';
        }
        if (swipeStartRef.current.axis === 'x') {
          e.preventDefault();
          const atStartEdge = safeIndex === 0 && dx > 0;
          const atEndEdge = safeIndex >= sortedPhotos.length - 1 && dx < 0;
          const damped = (atStartEdge || atEndEdge) ? dx * 0.32 : dx;
          swipeStartRef.current.lastDx = damped;
          setSwipeOffsetX(damped);
        }
      }
    };

    const onTouchEnd = (e) => {
      if (e.touches.length < 2) pinchStateRef.current = null;
      if (e.touches.length === 0) {
        panDragRef.current = null;
        if (swipeStartRef.current) {
          const { axis, lastDx } = swipeStartRef.current;
          swipeStartRef.current = null;
          setIsSwiping(false);
          setSwipeOffsetX(0);
          if (axis === 'x' && Math.abs(lastDx) > 48) {
            if (lastDx < 0) setActiveIndex((i) => Math.min(sortedPhotos.length - 1, i + 1));
            else setActiveIndex((i) => Math.max(0, i - 1));
          }
        }
      }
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
  }, [open, resolvedViewMode, safeIndex]);

  useEffect(() => {
    if (!open || resolvedViewMode !== 'compare') return undefined;
    const els = comparePaneRefs.current.filter(Boolean);
    if (!els.length) return undefined;

    const getTouchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
      applyCompareZoom(compareZoomRef.current * factor);
    };

    const onTouchStart = (e) => {
      if (e.touches.length === 2) {
        compareSwipeRefs.current = [null, null];
        comparePanDragRef.current = null;
        comparePinchRef.current = {
          dist: getTouchDist(e.touches[0], e.touches[1]),
          scale: compareZoomRef.current,
        };
      } else if (e.touches.length === 1 && compareZoomRef.current > 1.01) {
        compareSwipeRefs.current = [null, null];
        comparePanDragRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: comparePanRef.current.x,
          panY: comparePanRef.current.y,
        };
        compareDidPanRef.current = false;
      }
    };

    const onTouchMove = (e) => {
      if (e.touches.length === 2 && comparePinchRef.current) {
        e.preventDefault();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        if (comparePinchRef.current.dist > 0) {
          applyCompareZoom(comparePinchRef.current.scale * (dist / comparePinchRef.current.dist));
        }
      } else if (e.touches.length === 1 && comparePanDragRef.current && compareZoomRef.current > 1.01) {
        e.preventDefault();
        const dx = e.touches[0].clientX - comparePanDragRef.current.x;
        const dy = e.touches[0].clientY - comparePanDragRef.current.y;
        if (Math.hypot(dx, dy) > 4) compareDidPanRef.current = true;
        applyCompareZoom(compareZoomRef.current, {
          x: comparePanDragRef.current.panX + dx,
          y: comparePanDragRef.current.panY + dy,
        });
      }
    };

    const onTouchEnd = (e) => {
      if (e.touches.length < 2) comparePinchRef.current = null;
      if (e.touches.length === 0) comparePanDragRef.current = null;
    };

    for (const el of els) {
      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', onTouchEnd, { passive: true });
      el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    }
    return () => {
      for (const el of els) {
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
      }
    };
  }, [open, resolvedViewMode, safeComparePair]);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  // Preload adjacent photos in browser cache for instant swiping & comparing
  useEffect(() => {
    if (!open || !sortedPhotos.length) return;
    const candidateIndices = resolvedViewMode === 'compare'
      ? [
          safeComparePair[0] - 1,
          safeComparePair[0] + 1,
          safeComparePair[1] - 1,
          safeComparePair[1] + 1,
        ]
      : [safeIndex + 1, safeIndex + 2, safeIndex + 3, safeIndex - 1];
    const unique = new Set(candidateIndices);
    for (const idx of unique) {
      const target = sortedPhotos[idx];
      if (target?.imageUrl) {
        const img = new Image();
        img.src = target.imageUrl;
      }
    }
  }, [open, resolvedViewMode, safeIndex, safeComparePair, sortedPhotos]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Escape') {
        if (comparePickerSlot !== null) {
          setComparePickerSlot(null);
          return;
        }
        if (confirmSubmit) {
          setConfirmSubmit(false);
          return;
        }
        onClose();
        return;
      }
      if (comparePickerSlot !== null || confirmSubmit) return;

      if (resolvedViewMode === 'single') {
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
      } else if (resolvedViewMode === 'compare') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepComparePane(activeCompareSlot, 1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepComparePane(activeCompareSlot, -1);
        }
        if (e.key === 'a' || e.key === 'A') setActiveCompareSlot(0);
        if (e.key === 'b' || e.key === 'B') setActiveCompareSlot(1);
        if (e.key === '1' && comparePhotos[0] && !submittedAt) {
          e.preventDefault();
          togglePhoto(comparePhotos[0]);
        }
        if (e.key === '2' && comparePhotos[1] && !submittedAt) {
          e.preventDefault();
          togglePhoto(comparePhotos[1]);
        }
        if (e.key === 's' || e.key === 'S') {
          e.preventDefault();
          swapComparePanes();
        }
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          if (compareZoomRef.current > 1.01) resetCompareZoom();
          else applyCompareZoom(2);
        }
        if (e.key === '0' && compareZoomRef.current > 1.01) {
          e.preventDefault();
          resetCompareZoom();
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
            aria-selected={resolvedViewMode === 'single'}
            className={resolvedViewMode === 'single' ? 'is-active' : ''}
            onClick={() => setViewMode('single')}
          >
            Single
          </button>
          {canCompare ? (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedViewMode === 'compare'}
              className={resolvedViewMode === 'compare' ? 'is-active' : ''}
              onClick={enterCompareMode}
            >
              Compare
            </button>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={resolvedViewMode === 'grid'}
            className={resolvedViewMode === 'grid' ? 'is-active' : ''}
            onClick={() => setViewMode('grid')}
          >
            Grid
          </button>
        </div>
      </header>

      {resolvedViewMode === 'single' && currentPhoto ? (
        <div className="public-print-stage">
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
            <div
              className={`public-print-carousel-track${isSwiping ? ' is-dragging' : ''}`}
              style={{
                transform: `translate3d(calc(${-safeIndex * 100}% + ${swipeOffsetX}px), 0, 0)`,
              }}
            >
              {sortedPhotos.map((photo, idx) => {
                const isNear = Math.abs(idx - safeIndex) <= 2;
                const isCurrent = idx === safeIndex;
                return (
                  <div key={photo.id} className="public-print-carousel-slide">
                    {isNear ? (
                      <img
                        src={photo.imageUrl}
                        alt={stripFileExtension(photo.filename)}
                        className="public-print-photo"
                        draggable={false}
                        style={isCurrent && zoomScale > 1.01 ? {
                          transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
                        } : undefined}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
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
      ) : resolvedViewMode === 'compare' && comparePhotos[0] && comparePhotos[1] ? (
        <div className="public-print-compare-stage">
          <div className="public-print-compare-toolbar">
            <button
              type="button"
              className="public-print-compare-tool-btn"
              onClick={swapComparePanes}
              aria-label="Swap photos A and B"
            >
              <SwapIcon />
              <span>Swap A ↔ B</span>
            </button>
            <button
              type="button"
              className={`public-print-compare-tool-btn${compareZoom > 1.01 ? ' is-active' : ''}`}
              onClick={() => {
                if (compareZoomRef.current > 1.01) resetCompareZoom();
                else applyCompareZoom(2);
              }}
              aria-label={compareZoom > 1.01 ? 'Reset synced zoom' : 'Zoom both photos 2x'}
            >
              <ZoomIcon zoomed={compareZoom > 1.01} />
              <span>{compareZoom > 1.01 ? `${compareZoom.toFixed(1)}× · Reset` : 'Sync Zoom 2×'}</span>
            </button>
          </div>

          <div className="public-print-compare-grid">
            {[0, 1].map((slot) => {
              const photo = comparePhotos[slot];
              const idx = safeComparePair[slot];
              const otherIdx = safeComparePair[slot === 0 ? 1 : 0];
              const slotLabel = slot === 0 ? 'A' : 'B';
              const canPrev = stepCompareIndex(idx, -1, sortedPhotos.length, otherIdx) !== idx;
              const canNext = stepCompareIndex(idx, 1, sortedPhotos.length, otherIdx) !== idx;
              const isBursting = compareHeartBurst.slot === slot && compareHeartBurst.seq > 0;
              return (
                <section
                  key={slotLabel}
                  className={`public-print-compare-pane${photo.selected ? ' is-selected' : ''}${activeCompareSlot === slot ? ' is-focused' : ''}`}
                  aria-label={`Compare photo ${slotLabel}`}
                  onPointerDown={() => setActiveCompareSlot(slot)}
                >
                  <div
                    ref={(node) => { comparePaneRefs.current[slot] = node; }}
                    className={`public-print-compare-media${compareZoom > 1.01 ? ' is-zoomed' : ''}`}
                    onTouchStart={(e) => {
                      if (e.touches.length === 1 && compareZoomRef.current <= 1.01) {
                        compareSwipeRefs.current[slot] = {
                          x: e.touches[0].clientX,
                          y: e.touches[0].clientY,
                        };
                      }
                    }}
                    onTouchEnd={(e) => {
                      if (compareZoomRef.current > 1.01) {
                        compareSwipeRefs.current[slot] = null;
                        return;
                      }
                      const start = compareSwipeRefs.current[slot];
                      if (!start || e.changedTouches.length !== 1) return;
                      const dx = e.changedTouches[0].clientX - start.x;
                      const dy = e.changedTouches[0].clientY - start.y;
                      compareSwipeRefs.current[slot] = null;
                      if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                        stepComparePane(slot, dx < 0 ? 1 : -1);
                      }
                    }}
                    onMouseDown={(e) => {
                      if (compareZoomRef.current <= 1.01 || e.button !== 0) return;
                      e.preventDefault();
                      const startX = e.clientX;
                      const startY = e.clientY;
                      const origPan = { ...comparePanRef.current };
                      compareDidPanRef.current = false;
                      const onMove = (ev) => {
                        const dx = ev.clientX - startX;
                        const dy = ev.clientY - startY;
                        if (Math.hypot(dx, dy) > 4) compareDidPanRef.current = true;
                        applyCompareZoom(compareZoomRef.current, {
                          x: origPan.x + dx,
                          y: origPan.y + dy,
                        });
                      };
                      const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                      };
                      window.addEventListener('mousemove', onMove);
                      window.addEventListener('mouseup', onUp);
                    }}
                    onClick={() => {
                      setActiveCompareSlot(slot);
                      if (compareDidPanRef.current) {
                        compareDidPanRef.current = false;
                        return;
                      }
                      if (compareZoomRef.current > 1.01) return;
                      const now = Date.now();
                      if (
                        compareLastTapRef.current.slot === slot
                        && now - compareLastTapRef.current.time < 300
                      ) {
                        compareLastTapRef.current = { slot: -1, time: 0 };
                        if (!submittedAt && photo) {
                          if (!photo.selected) {
                            setCompareHeartBurst((prev) => ({ slot, seq: prev.seq + 1 }));
                          }
                          togglePhoto(photo);
                        }
                      } else {
                        compareLastTapRef.current = { slot, time: now };
                      }
                    }}
                  >
                    <span className="public-print-compare-badge" aria-hidden="true">{slotLabel}</span>
                    <img
                      src={photo.imageUrl}
                      alt={`${slotLabel}: ${stripFileExtension(photo.filename)}`}
                      className="public-print-compare-img"
                      draggable={false}
                      style={compareZoom > 1.01 ? {
                        transform: `translate3d(${comparePan.x}px, ${comparePan.y}px, 0) scale(${compareZoom})`,
                      } : undefined}
                    />
                    {isBursting ? (
                      <span
                        key={`${slot}-${compareHeartBurst.seq}`}
                        className="public-print-heart-burst"
                        aria-hidden="true"
                      >
                        <HeartIcon filled />
                      </span>
                    ) : null}
                  </div>

                  <div className="public-print-compare-bar">
                    <div className="public-print-compare-step-group">
                      <button
                        type="button"
                        className="public-print-compare-step"
                        disabled={!canPrev}
                        onClick={() => stepComparePane(slot, -1)}
                        aria-label={`Previous photo for ${slotLabel}`}
                      >
                        <ChevronIcon dir="left" />
                      </button>
                      <button
                        type="button"
                        className="public-print-compare-pick"
                        onClick={() => {
                          setActiveCompareSlot(slot);
                          setComparePickerFilter('all');
                          setComparePickerSlot(slot);
                        }}
                        aria-label={`Choose photo for slot ${slotLabel}`}
                      >
                        <span className="public-print-compare-pick-idx">{idx + 1}/{sortedPhotos.length}</span>
                        <strong className="public-print-compare-pick-name">
                          {stripFileExtension(photo.filename)}
                        </strong>
                      </button>
                      <button
                        type="button"
                        className="public-print-compare-step"
                        disabled={!canNext}
                        onClick={() => stepComparePane(slot, 1)}
                        aria-label={`Next photo for ${slotLabel}`}
                      >
                        <ChevronIcon dir="right" />
                      </button>
                    </div>
                    <button
                      type="button"
                      className={`public-print-heart public-print-heart--compact${photo.selected ? ' is-selected' : ''}`}
                      disabled={!!submittedAt}
                      onClick={() => togglePhoto(photo)}
                      aria-label={photo.selected ? `Remove ${slotLabel} from print selection` : `Select ${slotLabel} for print`}
                      aria-pressed={!!photo.selected}
                    >
                      <HeartIcon filled={!!photo.selected} />
                    </button>
                  </div>
                </section>
              );
            })}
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
          {onRequestExtraPhotos || extraPhotosUrl ? (
            <button
              type="button"
              className={`public-print-btn public-print-btn--ghost public-print-btn--extra${extraRequestSent ? ' is-sent' : ''}`}
              disabled={extraRequestBusy || extraRequestSent}
              onClick={onRequestExtraPhotos}
            >
              {extraRequestBusy
                ? 'Sending…'
                : (extraRequestSent ? 'Request Sent' : 'Request Extra Photos')}
            </button>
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

      {comparePickerSlot !== null ? (
        <div
          className="public-print-picker-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Choose photo for slot ${comparePickerSlot === 0 ? 'A' : 'B'}`}
          onClick={() => setComparePickerSlot(null)}
        >
          <div className="public-print-picker-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="public-print-picker-header">
              <strong>Choose Photo {comparePickerSlot === 0 ? 'A' : 'B'}</strong>
              <button
                type="button"
                className="public-print-close"
                onClick={() => setComparePickerSlot(null)}
                aria-label="Close picker"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="public-print-filters" role="tablist" aria-label="Filter compare picker">
              {[
                { key: 'all', label: `All (${sortedPhotos.length})` },
                { key: 'selected', label: `Selected (${selectedCount})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={comparePickerFilter === tab.key}
                  className={comparePickerFilter === tab.key ? 'is-active' : ''}
                  onClick={() => setComparePickerFilter(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="public-print-picker-grid">
              {filteredComparePicker.map((photo) => {
                const globalIdx = sortedPhotos.findIndex((p) => p.id === photo.id);
                const slotBadge = globalIdx === safeComparePair[0]
                  ? 'A'
                  : (globalIdx === safeComparePair[1] ? 'B' : '');
                return (
                  <button
                    key={photo.id}
                    type="button"
                    className={`public-print-picker-tile${photo.selected ? ' is-selected' : ''}${slotBadge ? ' is-loaded' : ''}`}
                    onClick={() => {
                      if (globalIdx >= 0) {
                        setComparePair((prev) => pickCompareSlotIndex(
                          prev,
                          comparePickerSlot,
                          globalIdx,
                          sortedPhotos.length,
                        ));
                      }
                      setComparePickerSlot(null);
                    }}
                  >
                    <span className="public-print-picker-thumb">
                      <img src={photo.imageUrl} alt={stripFileExtension(photo.filename)} loading="lazy" />
                      {slotBadge ? (
                        <span className="public-print-picker-slot-tag">{slotBadge}</span>
                      ) : null}
                      {photo.selected ? (
                        <span className="public-print-picker-heart-dot" aria-label="Selected">
                          <HeartIcon filled />
                        </span>
                      ) : null}
                    </span>
                    <span className="public-print-tile-name">{stripFileExtension(photo.filename)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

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