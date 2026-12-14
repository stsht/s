import { useEffect, useState } from 'react';
import { buildVaultMessage } from '../../../features/deliveries/deliveryMessages.js';
import { copyToClipboard } from './deliveryHelpers.js';

const PUBLIC_ORIGIN = 'https://sshots.pages.dev';

export function DeliveryVaultSection({ delivery, onUpdated }) {
  const vault = delivery?.client_vault || null;
  const clientId = String(vault?.client_id || delivery?.client_id || '').trim();
  const [busy, setBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPasscode, setCopiedPasscode] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [revealedPasscode, setRevealedPasscode] = useState('');
  const [editingPasscode, setEditingPasscode] = useState(false);
  const [customPasscode, setCustomPasscode] = useState('');
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    setRevealedPasscode('');
    setEditingPasscode(false);
    setCustomPasscode('');
    setConfirmRegen(false);
    setStatusMsg('');
  }, [clientId]);

  if (!clientId) return null;

  const enabled = Boolean(vault?.vault_enabled);
  const vaultCode = String(vault?.vault_code || '').trim();
  const sessionCount = Math.max(1, Number(vault?.delivery_count) || 1);
  const vaultPath = vaultCode ? `/v/${vaultCode}` : '';
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : PUBLIC_ORIGIN;
  const fullUrl = vaultPath ? `${origin}${vaultPath}` : '';
  const publicShareUrl = vaultPath ? `${PUBLIC_ORIGIN}${vaultPath}` : '';
  const displayUrl = fullUrl.replace(/^https?:\/\//, '');

  async function mutateVault(payload, successLabel) {
    if (!clientId || busy) return;
    setBusy(true);
    setStatusMsg('');
    setConfirmRegen(false);
    try {
      const res = await fetch('/api/db-client-vault', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Update failed (${res.status}).`);
      if (data.generatedPasscode) {
        setRevealedPasscode(String(data.generatedPasscode));
      } else if (payload.action === 'disable') {
        setRevealedPasscode('');
      }
      setEditingPasscode(false);
      setCustomPasscode('');
      onUpdated?.({
        client_vault: {
          client_id: clientId,
          delivery_count: sessionCount,
          ...(data.vault || {}),
        },
      });
      if (successLabel) setStatusMsg(successLabel);
    } catch (err) {
      setStatusMsg(err?.message || 'Could not update personal vault.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyUrl() {
    if (!fullUrl) return;
    await copyToClipboard(fullUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1400);
  }

  async function handleCopyPasscode() {
    if (!revealedPasscode) return;
    await copyToClipboard(revealedPasscode);
    setCopiedPasscode(true);
    setTimeout(() => setCopiedPasscode(false), 1400);
  }

  async function handleCopyMessage() {
    if (!publicShareUrl) return;
    const msg = buildVaultMessage({
      title: delivery?.title ?? 'Ms.',
      clientName: delivery?.client_name || 'Client',
      link: publicShareUrl,
      passcode: revealedPasscode,
    });
    await copyToClipboard(msg);
    setCopiedMessage(true);
    setTimeout(() => setCopiedMessage(false), 1600);
  }

  return (
    <section className="dd-vault" aria-label="Client Personal Vault">
      <div className="dd-guest-share-head">
        <div className="dd-guest-share-title">
          <p className="eyebrow">Personal Vault</p>
          <span className={`dd-highlights-pill${sessionCount >= 2 ? ' is-repeat' : ''}`}>
            {sessionCount} {sessionCount === 1 ? 'Session' : 'Sessions'}
          </span>
          <span className={`dd-highlights-pill${enabled && vaultCode ? ' is-set' : ''}`}>
            {enabled && vaultCode ? 'Active' : 'Off'}
          </span>
        </div>
        <button
          type="button"
          className="dd-highlights-btn"
          disabled={busy}
          onClick={() => mutateVault(
            { action: enabled ? 'disable' : 'enable' },
            enabled ? 'Personal vault disabled.' : 'Personal vault enabled.',
          )}
        >
          {busy ? 'Saving…' : (enabled ? 'Disable' : 'Enable')}
        </button>
      </div>

      {revealedPasscode ? (
        <div className="dd-vault-passcode-banner" role="status">
          <div className="dd-vault-passcode-meta">
            <span>New Vault Passcode (shown once)</span>
            <strong>{revealedPasscode}</strong>
          </div>
          <div className="dd-highlights-actions">
            <button
              type="button"
              className="dd-highlights-btn"
              onClick={handleCopyPasscode}
            >
              {copiedPasscode ? 'Copied' : 'Copy Passcode'}
            </button>
            <button
              type="button"
              className="dd-highlights-btn"
              onClick={handleCopyMessage}
            >
              {copiedMessage ? 'Message Copied' : 'Copy Message'}
            </button>
          </div>
        </div>
      ) : null}

      {enabled && vaultCode ? (
        <div className="dd-guest-share-body">
          <div className="dd-guest-share-url-row">
            <button
              type="button"
              className="dd-guest-share-url"
              onClick={handleCopyUrl}
              title="Click to copy Personal Vault link"
            >
              <span>{displayUrl}</span>
              <small>{copiedUrl ? 'Copied' : 'Copy'}</small>
            </button>
            <button
              type="button"
              className="dd-highlights-btn"
              onClick={handleCopyMessage}
              title="Copy client invite message for this Personal Vault"
            >
              {copiedMessage ? 'Copied' : 'Copy Message'}
            </button>
            <a
              className="dd-highlights-btn"
              href={vaultPath}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open
            </a>
          </div>

          {!revealedPasscode ? (
            <p className="dd-highlights-hint dd-guest-share-note">
              Passcode is stored hashed — click Reset Passcode or Set Passcode to issue a new one and copy the full invite message.
            </p>
          ) : null}

          {editingPasscode ? (
            <form
              className="dd-vault-custom-form"
              onSubmit={(e) => {
                e.preventDefault();
                const clean = customPasscode.trim();
                if (clean.length < 4) {
                  setStatusMsg('Passcode must be at least 4 characters.');
                  return;
                }
                mutateVault({ action: 'reset_passcode', passcode: clean }, 'Vault passcode updated (old sessions signed out).');
              }}
            >
              <input
                type="text"
                className="dd-vault-input"
                value={customPasscode}
                onChange={(e) => setCustomPasscode(e.target.value)}
                placeholder="Custom passcode (min. 4 chars)"
                aria-label="Custom vault passcode"
                autoComplete="off"
                spellCheck="false"
                disabled={busy}
              />
              <button type="submit" className="dd-highlights-btn" disabled={busy}>
                Save
              </button>
              <button
                type="button"
                className="dd-highlights-btn"
                disabled={busy}
                onClick={() => {
                  setEditingPasscode(false);
                  setCustomPasscode('');
                }}
              >
                Cancel
              </button>
            </form>
          ) : null}

          <div className="dd-guest-share-foot">
            <div className="dd-highlights-actions">
              <button
                type="button"
                className="dd-highlights-btn"
                disabled={busy}
                onClick={() => mutateVault(
                  { action: 'reset_passcode' },
                  'New passcode generated (old sessions signed out).',
                )}
              >
                Reset Passcode
              </button>
              <button
                type="button"
                className="dd-highlights-btn"
                disabled={busy}
                onClick={() => setEditingPasscode((v) => !v)}
              >
                Set Passcode
              </button>
            </div>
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
                  onClick={() => mutateVault(
                    { action: 'regenerate' },
                    'New vault link generated (old link revoked).',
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
                Regenerate Link
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="dd-highlights-hint dd-guest-share-note">
          One private link collecting all of this client&apos;s photo sessions in one place (protected by a personal passcode).
        </p>
      )}

      {statusMsg ? <p className="dd-highlights-status" role="status">{statusMsg}</p> : null}
    </section>
  );
}
