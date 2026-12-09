import { useState } from 'react';
import { copyToClipboard } from './deliveryHelpers.js';

const PUBLIC_ORIGIN = 'https://sshots.pages.dev';

export function DeliveryGuestShareSection({ delivery, onUpdated }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const deliveryId = String(delivery?.id || '').trim();
  const enabled = Boolean(delivery?.guest_enabled);
  const guestCode = String(delivery?.guest_code || '').trim();
  const guestPath = guestCode ? `/s/${guestCode}` : '';
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : PUBLIC_ORIGIN;
  const fullUrl = guestPath ? `${origin}${guestPath}` : '';
  const displayUrl = fullUrl.replace(/^https?:\/\//, '');

  async function mutateGuestShare(payload, successLabel) {
    if (!deliveryId || busy) return;
    setBusy(true);
    setStatusMsg('');
    setConfirmRegen(false);
    try {
      const res = await fetch('/api/db-guest-share', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deliveryId, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `Update failed (${res.status}).`);
      onUpdated?.({
        guest_enabled: Boolean(data.guest_enabled),
        guest_code: String(data.guest_code || ''),
      });
      if (successLabel) setStatusMsg(successLabel);
    } catch (err) {
      setStatusMsg(err?.message || 'Could not update family share link.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    if (!fullUrl) return;
    await copyToClipboard(fullUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <section className="dd-guest-share" aria-label="Family and guest share link">
      <div className="dd-guest-share-head">
        <div className="dd-guest-share-title">
          <p className="eyebrow">Family &amp; Guest Link</p>
          <span className={`dd-highlights-pill${enabled && guestCode ? ' is-set' : ''}`}>
            {enabled && guestCode ? 'Active' : 'Off'}
          </span>
        </div>
        <button
          type="button"
          className={`dd-highlights-btn${enabled ? '' : ' is-enable'}`}
          disabled={busy}
          onClick={() => mutateGuestShare(
            { enabled: !enabled },
            enabled ? 'Family link disabled.' : 'Family link enabled.',
          )}
        >
          {busy ? 'Saving…' : (enabled ? 'Disable' : 'Enable')}
        </button>
      </div>

      {enabled && guestCode ? (
        <div className="dd-guest-share-body">
          <div className="dd-guest-share-url-row">
            <button
              type="button"
              className="dd-guest-share-url"
              onClick={handleCopy}
              title="Click to copy family share link"
            >
              <span>{displayUrl}</span>
              <small>{copied ? 'Copied' : 'Copy'}</small>
            </button>
            <a
              className="dd-highlights-btn"
              href={guestPath}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open
            </a>
          </div>
          <div className="dd-guest-share-foot">
            <span className="dd-highlights-hint">
              Read-only · Cover, Sneak Peek &amp; Drive/Dropbox only
            </span>
            {confirmRegen ? (
              <div className="dd-highlights-actions">
                <button
                  type="button"
                  className="dd-highlights-btn"
                  disabled={busy}
                  onClick={() => setConfirmRegen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="dd-highlights-btn is-danger"
                  disabled={busy}
                  onClick={() => mutateGuestShare(
                    { regenerate: true, enabled: true },
                    'New link generated (old link revoked).',
                  )}
                >
                  Confirm Reset
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="dd-highlights-btn"
                disabled={busy}
                onClick={() => setConfirmRegen(true)}
              >
                Regenerate
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="dd-highlights-hint dd-guest-share-note">
          Off by default. Enable to create a read-only link for family &amp; guests (no invoice, prices, payment proof, or print selection).
        </p>
      )}

      {statusMsg ? <p className="dd-highlights-status" role="status">{statusMsg}</p> : null}
    </section>
  );
}
