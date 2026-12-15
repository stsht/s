import { useCallback, useEffect, useState } from 'react';

export function DeliveryStorageSection({ deliveryId }) {
  const [status, setStatus] = useState(null);
  const [busyTarget, setBusyTarget] = useState('');
  const [confirmTarget, setConfirmTarget] = useState('');
  const [feedback, setFeedback] = useState('');

  const loadStatus = useCallback(async () => {
    if (!deliveryId) return;
    try {
      const res = await fetch(`/api/delivery-workspace-status?deliveryId=${encodeURIComponent(deliveryId)}`, {
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setStatus(data);
      }
    } catch {
      // Ignore background fetch errors.
    }
  }, [deliveryId]);

  useEffect(() => {
    setStatus(null);
    setConfirmTarget('');
    setFeedback('');
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const onExternalUpdate = (ev) => {
      if (ev?.detail?.deliveryId && ev.detail.deliveryId !== deliveryId) return;
      loadStatus();
    };
    window.addEventListener('ss:highlights-updated', onExternalUpdate);
    return () => window.removeEventListener('ss:highlights-updated', onExternalUpdate);
  }, [deliveryId, loadStatus]);

  useEffect(() => {
    if (!confirmTarget) return undefined;
    const t = setTimeout(() => setConfirmTarget(''), 4000);
    return () => clearTimeout(t);
  }, [confirmTarget]);

  const printCount = Number(status?.printPhotoCount || 0);
  const editCacheCount = Number(status?.editActiveCacheCount || 0);
  const heroCount = Number(status?.heroHighlightCount || 0);
  const hasCleanable = printCount > 0 || editCacheCount > 0;

  // Auto-hide Storage & Cleanup for Drive-backed deliveries with 0 cleanable R2 cache
  if (!status || (!hasCleanable && !feedback)) {
    return null;
  }

  async function handleCleanup(target) {
    if (!deliveryId || busyTarget) return;
    if (confirmTarget !== target) {
      setConfirmTarget(target);
      return;
    }
    setConfirmTarget('');
    setBusyTarget(target);
    setFeedback('');
    try {
      const res = await fetch('/api/delivery-workspace-cleanup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId, target }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Cleanup failed.');
      }
      const parts = [];
      if (data.clearedPrintPhotos > 0) parts.push(`${data.clearedPrintPhotos} print photos`);
      if (data.clearedEditSessions > 0) parts.push(`${data.clearedEditSessions} edit cache`);
      setFeedback(
        parts.length
          ? `Cleared ${parts.join(' & ')} · ${data.heroHighlightCount} Hero kept ✓`
          : `Workspace already clean · ${data.heroHighlightCount} Hero kept`,
      );
      await loadStatus();
      window.dispatchEvent(new CustomEvent('ss:highlights-updated', { detail: { deliveryId } }));
    } catch (err) {
      setFeedback(err?.message || 'Could not clean workspace.');
    } finally {
      setBusyTarget('');
    }
  }

  return (
    <section className="dd-highlights" aria-label="Workspace storage cleanup">
      <div className="dd-highlights-head">
        <span className="dd-eyebrow">Storage &amp; Cleanup</span>
        <span className={`dd-highlights-pill${hasCleanable ? '' : ' is-set'}`}>
          {hasCleanable ? 'Active Cache' : 'Clean'}
        </span>
      </div>
      <p className="dd-highlights-hint">
        Print: {printCount} · Edit Cache: {editCacheCount} · Hero: {heroCount} (Always Protected)
      </p>
      <div className="dd-highlights-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
        <button
          type="button"
          className={`dd-highlights-btn${confirmTarget === 'print' ? ' is-danger' : ''}`}
          disabled={!printCount || Boolean(busyTarget)}
          onClick={() => handleCleanup('print')}
          title={printCount ? 'Remove uploaded Print Selection photos from R2 (Hero stays safe)' : 'No Print Selection photos to clear'}
        >
          {busyTarget === 'print'
            ? 'Clearing…'
            : confirmTarget === 'print'
              ? `Confirm Clear Print (${printCount})?`
              : 'Clear Print Photos'}
        </button>
        <button
          type="button"
          className={`dd-highlights-btn${confirmTarget === 'edit' ? ' is-danger' : ''}`}
          disabled={!editCacheCount || Boolean(busyTarget)}
          onClick={() => handleCleanup('edit')}
          title={editCacheCount ? 'Remove /edit preview cache from R2 (keeps picks, ratings & Hero)' : 'No active /edit R2 cache to clear'}
        >
          {busyTarget === 'edit'
            ? 'Clearing…'
            : confirmTarget === 'edit'
              ? `Confirm Clear Edit (${editCacheCount})?`
              : 'Clear Edit Cache'}
        </button>
        <button
          type="button"
          className={`dd-highlights-btn${confirmTarget === 'all' ? ' is-danger' : ''}`}
          disabled={!hasCleanable || Boolean(busyTarget)}
          onClick={() => handleCleanup('all')}
          title={hasCleanable ? 'Clear both Print photos and /edit R2 cache while keeping Hero Highlights & Payment Proofs' : 'Nothing to clean'}
        >
          {busyTarget === 'all'
            ? 'Cleaning…'
            : confirmTarget === 'all'
              ? 'Confirm Clean Workspace?'
              : 'Clean Workspace (Keep Hero)'}
        </button>
      </div>
      {feedback ? <p className="dd-highlights-status" role="status">{feedback}</p> : null}
    </section>
  );
}
