import { useEffect, useRef, useState } from 'react';
import { buildHighlightDownloadFilename } from '../utils/highlights.js';
import { shareOrDownloadStoryPolaroid } from '../utils/storyPolaroid.js';

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ dir = 'left' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={dir === 'left' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 5h3.5v14H7V5Zm6.5 0H17v14h-3.5V5Z" />
    </svg>
  );
}

function StoryIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="3" width="16" height="18" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <rect x="6.8" y="5.8" width="10.4" height="9.2" rx="1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 15V4m0 0-4 4m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

async function convertBlobToJpeg(blob) {
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob)
    : await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
        img.src = url;
      });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width || bitmap.naturalWidth || 1;
    canvas.height = bitmap.height || bitmap.naturalHeight || 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (out) => (out ? resolve(out) : reject(new Error('Could not encode JPEG.'))),
        'image/jpeg',
        0.92,
      );
    });
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}

export function HighlightLightbox({
  open,
  items = [],
  index = 0,
  onIndexChange,
  onClose,
  folderLabel = '',
}) {
  const [busyAction, setBusyAction] = useState('');
  const [feedback, setFeedback] = useState('');
  const [slideshowPlaying, setSlideshowPlaying] = useState(false);
  const swipeStartRef = useRef(null);
  const feedbackTimerRef = useRef(null);

  const safeIndex = Math.min(Math.max(0, index), Math.max(0, items.length - 1));
  const current = items[safeIndex] || null;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  useEffect(() => () => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) setSlideshowPlaying(false);
  }, [open]);

  useEffect(() => {
    if (!open || !slideshowPlaying || items.length <= 1) return undefined;
    const timer = window.setTimeout(() => {
      const next = safeIndex + 1 < items.length ? safeIndex + 1 : 0;
      onIndexChange?.(next);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [open, slideshowPlaying, safeIndex, items.length, onIndexChange]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === ' ' && items.length > 1) {
        e.preventDefault();
        setSlideshowPlaying((p) => !p);
      }
      if (e.key === 'ArrowRight' && safeIndex < items.length - 1) {
        setSlideshowPlaying(false);
        onIndexChange?.(safeIndex + 1);
      }
      if (e.key === 'ArrowLeft' && safeIndex > 0) {
        setSlideshowPlaying(false);
        onIndexChange?.(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, safeIndex, items.length, onClose, onIndexChange]);

  // Preload neighbor images for instant swiping
  useEffect(() => {
    if (!open || !items.length) return;
    for (const off of [-1, 1]) {
      const target = items[safeIndex + off];
      if (target?.imageUrl) {
        const img = new Image();
        img.src = target.imageUrl;
      }
    }
  }, [open, safeIndex, items]);

  if (!open || !current) return null;

  function flashFeedback(msg) {
    setFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback(''), 1800);
  }

  async function fetchCurrentBlob() {
    const res = await fetch(current.imageUrl, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Could not load photo.');
    return await res.blob();
  }

  async function handleSave() {
    if (busyAction) return;
    setBusyAction('save');
    try {
      const rawBlob = await fetchCurrentBlob();
      // Convert WebP to JPEG on Save so iOS/Android Gallery & IG Story always recognize it smoothly
      let outputBlob = rawBlob;
      let filename = buildHighlightDownloadFilename(current, folderLabel, safeIndex);
      if (rawBlob.type === 'image/webp') {
        try {
          outputBlob = await convertBlobToJpeg(rawBlob);
          filename = filename.replace(/\.webp$/i, '.jpg');
        } catch {
          outputBlob = rawBlob;
        }
      }
      const objectUrl = URL.createObjectURL(outputBlob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      flashFeedback('Saved');
    } catch {
      flashFeedback('Could not save');
    } finally {
      setBusyAction('');
    }
  }

  async function handleShare() {
    if (!canShare || busyAction) return;
    setBusyAction('share');
    try {
      const rawBlob = await fetchCurrentBlob();
      let filename = buildHighlightDownloadFilename(current, folderLabel, safeIndex);
      let shareBlob = rawBlob;
      if (rawBlob.type === 'image/webp') {
        try {
          shareBlob = await convertBlobToJpeg(rawBlob);
          filename = filename.replace(/\.webp$/i, '.jpg');
        } catch {
          shareBlob = rawBlob;
        }
      }
      const file = new File([shareBlob], filename, { type: shareBlob.type || 'image/jpeg' });
      const title = folderLabel ? `StarShots — ${folderLabel}` : 'StarShots Highlight';
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ title, files: [file] });
      } else {
        await navigator.share({ title, url: window.location.href });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      flashFeedback('Share unavailable');
    } finally {
      setBusyAction('');
    }
  }

  async function handleShareStory(mode = 'single') {
    if (busyAction) return;
    const actionKey = mode === 'collage' ? 'story-collage' : 'story-single';
    setBusyAction(actionKey);
    try {
      const targetPhotos = mode === 'collage' ? items : [current];
      const res = await shareOrDownloadStoryPolaroid({
        photos: targetPhotos,
        name: folderLabel,
        mode,
      });
      if (res.method === 'download') flashFeedback('Story saved');
    } catch {
      flashFeedback('Could not create Story');
    } finally {
      setBusyAction('');
    }
  }

  return (
    <div
      className="public-hl-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Highlight photo preview"
      onClick={onClose}
    >
      <header className="public-hl-lightbox-top" onClick={(e) => e.stopPropagation()}>
        <span className="public-hl-lightbox-count">
          {safeIndex + 1} / {items.length}
        </span>
        <button
          type="button"
          className="public-hl-lightbox-close"
          onClick={onClose}
          aria-label="Close preview"
        >
          <CloseIcon />
        </button>
      </header>

      <div
        className="public-hl-lightbox-stage"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          if (e.touches.length === 1) {
            swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
          }
        }}
        onTouchEnd={(e) => {
          const start = swipeStartRef.current;
          if (!start || e.changedTouches.length !== 1) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          swipeStartRef.current = null;
          if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            setSlideshowPlaying(false);
            if (dx < 0 && safeIndex < items.length - 1) onIndexChange?.(safeIndex + 1);
            else if (dx > 0 && safeIndex > 0) onIndexChange?.(safeIndex - 1);
          }
        }}
      >
        {items.length > 1 ? (
          <button
            type="button"
            className="public-hl-lightbox-nav public-hl-lightbox-nav--prev"
            disabled={safeIndex === 0}
            onClick={() => onIndexChange?.(safeIndex - 1)}
            aria-label="Previous highlight"
          >
            <ChevronIcon dir="left" />
          </button>
        ) : null}

        <img
          key={current.id || current.imageUrl}
          src={current.imageUrl}
          alt={current.role === 'cover' ? 'Cover photo' : `Sneak peek ${safeIndex + 1}`}
          className={`public-hl-lightbox-img${slideshowPlaying ? ' is-slideshow' : ''}`}
          draggable={false}
        />

        {items.length > 1 ? (
          <button
            type="button"
            className="public-hl-lightbox-nav public-hl-lightbox-nav--next"
            disabled={safeIndex >= items.length - 1}
            onClick={() => onIndexChange?.(safeIndex + 1)}
            aria-label="Next highlight"
          >
            <ChevronIcon dir="right" />
          </button>
        ) : null}
      </div>

      <footer className="public-hl-lightbox-actions" onClick={(e) => e.stopPropagation()}>
        {items.length > 1 ? (
          <button
            type="button"
            className={`public-hl-action-btn${slideshowPlaying ? ' is-playing' : ''}`}
            onClick={() => setSlideshowPlaying((p) => !p)}
            aria-pressed={slideshowPlaying}
          >
            {slideshowPlaying ? <PauseIcon /> : <PlayIcon />}
            <span>{slideshowPlaying ? 'Pause' : 'Slideshow'}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="public-hl-action-btn"
          disabled={!!busyAction}
          onClick={handleSave}
        >
          <DownloadIcon />
          <span>{busyAction === 'save' ? 'Saving…' : (feedback === 'Saved' ? 'Saved' : 'Save')}</span>
        </button>
        <button
          type="button"
          className="public-hl-action-btn"
          disabled={!!busyAction}
          onClick={() => handleShareStory('single')}
          title="Create 9:16 Polaroid IG Story from this photo"
        >
          <StoryIcon />
          <span>{busyAction === 'story-single' ? 'Creating…' : 'Story'}</span>
        </button>
        {items.length >= 2 ? (
          <button
            type="button"
            className="public-hl-action-btn"
            disabled={!!busyAction}
            onClick={() => handleShareStory('collage')}
            title={`Create ${Math.min(6, items.length)}-photo Polaroid IG Story collage`}
          >
            <StoryIcon />
            <span>{busyAction === 'story-collage' ? 'Creating…' : `${Math.min(6, items.length)}-Photo Story`}</span>
          </button>
        ) : null}
        {canShare ? (
          <button
            type="button"
            className="public-hl-action-btn"
            disabled={!!busyAction}
            onClick={handleShare}
          >
            <ShareIcon />
            <span>{busyAction === 'share' ? 'Sharing…' : 'Share'}</span>
          </button>
        ) : null}
        {feedback && feedback !== 'Saved' ? (
          <span className="public-hl-feedback" role="status">{feedback}</span>
        ) : null}
      </footer>
    </div>
  );
}
