import { useEffect, useMemo, useRef, useState } from 'react';
import {
  compressHighlightImage,
  MAX_HERO_HIGHLIGHTS,
  normalizeHeroHighlights,
} from '../../../utils/highlights.js';

export function DeliveryHighlightsSection({ deliveryId }) {
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const fileInputRef = useRef(null);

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
          <span className="dd-highlights-hint">1600px WebP · Auto-shuffled on /g &amp; /s</span>
        </div>
        <div className="dd-highlights-grid">
          {heroPhotos.map((item, idx) => (
            <div key={item.id} className="dd-highlights-thumb">
              <img
                src={item.imageUrl}
                alt={item.filename || `Hero photo ${idx + 1}`}
                loading="lazy"
              />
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
          ))}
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
      </div>

      {statusMsg ? <p className="dd-highlights-status">{statusMsg}</p> : null}
    </section>
  );
}
