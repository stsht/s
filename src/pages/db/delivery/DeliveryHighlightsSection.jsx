import { useEffect, useMemo, useRef, useState } from 'react';
import {
  compressHighlightImage,
  formatHighlightBytes,
  MAX_SNEAK_PEEK_PHOTOS,
  splitHighlights,
} from '../../../utils/highlights.js';

export function DeliveryHighlightsSection({ deliveryId }) {
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyRole, setBusyRole] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const coverInputRef = useRef(null);
  const peekInputRef = useRef(null);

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

  const { cover, peeks } = useMemo(() => splitHighlights(highlights), [highlights]);
  const remainingPeeks = Math.max(0, MAX_SNEAK_PEEK_PHOTOS - peeks.length);

  async function uploadSingleHighlight(file, role) {
    const compressed = await compressHighlightImage(file, role);
    const form = new FormData();
    form.append('deliveryId', String(deliveryId));
    form.append('role', role);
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

  async function handleCoverChange(event) {
    const file = Array.from(event.target.files || []).find((f) => f.type.startsWith('image/'));
    event.target.value = '';
    if (!file || busyRole) return;
    setBusyRole('cover');
    setStatusMsg('Compressing cover to 1920px WebP…');
    try {
      const uploaded = await uploadSingleHighlight(file, 'cover');
      setHighlights((prev) => [uploaded, ...prev.filter((item) => item.role !== 'cover')]);
      setStatusMsg('Cover photo updated.');
    } catch (err) {
      setStatusMsg(err?.message || 'Could not upload cover photo.');
    } finally {
      setBusyRole('');
    }
  }

  async function handlePeeksChange(event) {
    const picked = Array.from(event.target.files || []).filter((f) => f.type.startsWith('image/'));
    event.target.value = '';
    if (!picked.length || busyRole || remainingPeeks <= 0) return;

    const batch = picked.slice(0, remainingPeeks);
    const clipped = picked.length > remainingPeeks;
    setBusyRole('peek');
    let uploadedCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < batch.length; i += 1) {
        setStatusMsg(`Compressing & uploading ${i + 1} / ${batch.length} (1600px WebP)…`);
        try {
          const uploaded = await uploadSingleHighlight(batch[i], 'peek');
          uploadedCount += 1;
          setHighlights((prev) => [...prev, uploaded]);
        } catch {
          failedCount += 1;
        }
      }
      if (failedCount > 0) {
        setStatusMsg(`Uploaded ${uploadedCount}, failed ${failedCount}.`);
      } else if (clipped) {
        setStatusMsg(`Uploaded ${uploadedCount} (capped at ${MAX_SNEAK_PEEK_PHOTOS} sneak peeks).`);
      } else {
        setStatusMsg(`Uploaded ${uploadedCount} sneak peek ${uploadedCount === 1 ? 'photo' : 'photos'}.`);
      }
    } finally {
      setBusyRole('');
    }
  }

  async function handleDelete(item) {
    if (!item?.id || deletingId || busyRole) return;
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
      setStatusMsg(item.role === 'cover' ? 'Cover photo removed.' : 'Sneak peek removed.');
    } catch (err) {
      setStatusMsg(err?.message || 'Could not remove highlight.');
    } finally {
      setDeletingId('');
    }
  }

  const summaryText = loading
    ? 'Loading…'
    : (cover || peeks.length)
      ? [cover ? 'Cover' : '', peeks.length ? `${peeks.length}/${MAX_SNEAK_PEEK_PHOTOS} Peeks` : ''].filter(Boolean).join(' · ')
      : 'Optional';

  return (
    <section className="dd-highlights" aria-label="Editorial cover and sneak peek">
      <div className="dd-highlights-head">
        <p className="eyebrow">Cover &amp; Sneak Peek</p>
        <span className={`dd-highlights-pill${cover || peeks.length ? ' is-set' : ''}`}>
          {summaryText}
        </span>
      </div>

      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="dd-highlights-file"
        onChange={handleCoverChange}
      />
      <input
        ref={peekInputRef}
        type="file"
        accept="image/*"
        multiple
        className="dd-highlights-file"
        onChange={handlePeeksChange}
      />

      <div className="dd-highlights-block">
        <div className="dd-highlights-subhead">
          <span>Editorial Cover</span>
          <span className="dd-highlights-hint">1920px WebP</span>
        </div>
        {cover ? (
          <div className="dd-highlights-cover-card">
            <img
              src={cover.imageUrl}
              alt={cover.filename || 'Editorial cover'}
              className="dd-highlights-cover-img"
              loading="lazy"
            />
            <div className="dd-highlights-cover-bar">
              <span className="dd-highlights-meta">
                {[
                  cover.width && cover.height ? `${cover.width}×${cover.height}` : '',
                  formatHighlightBytes(cover.bytes),
                ].filter(Boolean).join(' · ') || 'Cover photo'}
              </span>
              <div className="dd-highlights-actions">
                <button
                  type="button"
                  className="dd-highlights-btn"
                  disabled={!!busyRole || !!deletingId}
                  onClick={() => coverInputRef.current?.click()}
                >
                  {busyRole === 'cover' ? 'Uploading…' : 'Replace'}
                </button>
                <button
                  type="button"
                  className="dd-highlights-btn is-danger"
                  disabled={!!busyRole || deletingId === cover.id}
                  onClick={() => handleDelete(cover)}
                >
                  {deletingId === cover.id ? 'Removing…' : 'Remove'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="dd-highlights-drop"
            disabled={!!busyRole || loading}
            onClick={() => coverInputRef.current?.click()}
          >
            {busyRole === 'cover' ? 'Compressing & uploading cover…' : '+ Upload Editorial Cover'}
          </button>
        )}
      </div>

      <div className="dd-highlights-block">
        <div className="dd-highlights-subhead">
          <span>Sneak Peek ({peeks.length}/{MAX_SNEAK_PEEK_PHOTOS})</span>
          <span className="dd-highlights-hint">1600px WebP · 3–6 recommended</span>
        </div>
        <div className="dd-highlights-grid">
          {peeks.map((item, idx) => (
            <div key={item.id} className="dd-highlights-thumb">
              <img
                src={item.imageUrl}
                alt={item.filename || `Sneak peek ${idx + 1}`}
                loading="lazy"
              />
              <button
                type="button"
                className="dd-highlights-thumb-remove"
                disabled={!!busyRole || deletingId === item.id}
                onClick={() => handleDelete(item)}
                aria-label={`Remove sneak peek ${idx + 1}`}
                title="Remove"
              >
                ×
              </button>
            </div>
          ))}
          {remainingPeeks > 0 ? (
            <button
              type="button"
              className="dd-highlights-add-tile"
              disabled={!!busyRole || loading}
              onClick={() => peekInputRef.current?.click()}
            >
              <span>{busyRole === 'peek' ? 'Uploading…' : '+ Add'}</span>
              <small>{remainingPeeks} left</small>
            </button>
          ) : null}
        </div>
      </div>

      {statusMsg ? <p className="dd-highlights-status" role="status">{statusMsg}</p> : null}
    </section>
  );
}
