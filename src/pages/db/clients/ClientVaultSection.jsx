import { useEffect, useMemo, useState } from 'react';
import { buildVaultMessage } from '../../../features/deliveries/deliveryMessages.js';
import {
  readUseLastNamePref,
  writeUseLastNamePref,
  SALUTATION_PREF_EVENT,
} from '../../../utils/salutationPrefs.js';
import { copyToClipboard } from '../delivery/deliveryHelpers.js';

const PUBLIC_ORIGIN = 'https://sshots.pages.dev';

export function ClientVaultSection({ client, sessionCount = 0, onRefresh }) {
  const clientId = String(client?.client_id || '').trim();
  const title = client?.title ?? 'Ms.';
  const clientName = client?.name || client?.client_name || 'Client';

  const [localVault, setLocalVault] = useState(() => ({
    client_id: clientId,
    vault_enabled: Boolean(client?.vault_enabled),
    vault_code: String(client?.vault_code || '').trim(),
    has_passcode: Boolean(client?.has_passcode),
    vault_passcode: String(client?.vault_passcode || '').trim(),
  }));

  useEffect(() => {
    setLocalVault({
      client_id: clientId,
      vault_enabled: Boolean(client?.vault_enabled),
      vault_code: String(client?.vault_code || '').trim(),
      has_passcode: Boolean(client?.has_passcode),
      vault_passcode: String(client?.vault_passcode || '').trim(),
    });
  }, [clientId, client?.vault_enabled, client?.vault_code, client?.has_passcode, client?.vault_passcode]);

  const salutationKeys = useMemo(
    () => (clientId ? [`cli:${clientId}`] : []),
    [clientId],
  );
  const [useLastName, setUseLastName] = useState(() => readUseLastNamePref(salutationKeys));

  useEffect(() => {
    setUseLastName(readUseLastNamePref(salutationKeys));
  }, [salutationKeys]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPrefChange = () => {
      setUseLastName(readUseLastNamePref(salutationKeys));
    };
    window.addEventListener(SALUTATION_PREF_EVENT, onPrefChange);
    return () => window.removeEventListener(SALUTATION_PREF_EVENT, onPrefChange);
  }, [salutationKeys]);

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(''); // 'link' | 'pass' | 'msg' | ''
  const [editingPasscode, setEditingPasscode] = useState(false);
  const [customPasscode, setCustomPasscode] = useState('');
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    setExpanded(false);
    setEditingPasscode(false);
    setCustomPasscode('');
    setConfirmRegen(false);
    setStatusMsg('');
    setFlash('');
  }, [clientId]);

  if (!clientId) return null;

  const enabled = Boolean(localVault.vault_enabled);
  const vaultCode = String(localVault.vault_code || '').trim();
  const passcode = String(localVault.vault_passcode || '').trim();
  const vaultPath = vaultCode ? `/v/${vaultCode}` : '';
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : PUBLIC_ORIGIN;
  const fullUrl = vaultPath ? `${origin}${vaultPath}` : '';
  const publicShareUrl = vaultPath ? `${PUBLIC_ORIGIN}${vaultPath}` : '';
  const displayUrl = fullUrl.replace(/^https?:\/\//, '');

  const vaultMessage = useMemo(
    () => (publicShareUrl
      ? buildVaultMessage({
        title,
        clientName,
        link: publicShareUrl,
        passcode,
        useLastName,
      })
      : ''),
    [title, clientName, publicShareUrl, passcode, useLastName],
  );

  function triggerFlash(key) {
    setFlash(key);
    setTimeout(() => setFlash((prev) => (prev === key ? '' : prev)), 1400);
  }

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
      const nextVault = data.vault || {};
      setLocalVault((prev) => ({
        ...prev,
        vault_enabled: Boolean(nextVault.vault_enabled),
        vault_code: String(nextVault.vault_code || '').trim(),
        has_passcode: Boolean(nextVault.has_passcode),
        vault_passcode: String(data.generatedPasscode || nextVault.vault_passcode || (payload.action === 'disable' ? '' : prev.vault_passcode)).trim(),
      }));
      setEditingPasscode(false);
      setCustomPasscode('');
      if (successLabel) setStatusMsg(successLabel);
      onRefresh?.();
    } catch (err) {
      setStatusMsg(err?.message || 'Could not update personal vault.');
    } finally {
      setBusy(false);
    }
  }

  function handleToggleLastName(nextChecked) {
    const next = Boolean(nextChecked);
    setUseLastName(next);
    writeUseLastNamePref(salutationKeys, next);
  }

  return (
    <section className={`cv-section${enabled && vaultCode && !expanded ? ' is-collapsed' : ''}`} aria-label="Personal Vault">
      <div className="cv-head">
        {enabled && vaultCode ? (
          <button
            type="button"
            className="cv-toggle-trigger"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <span className="cv-head-left">
              <span className="cv-eyebrow">PERSONAL VAULT</span>
              {sessionCount > 0 ? (
                <span className="cv-pill">
                  {sessionCount} {sessionCount === 1 ? 'Event' : 'Events'}
                </span>
              ) : null}
              <span className="cv-pill is-active">Active</span>
            </span>
            <span className={`cv-chevron${expanded ? ' is-open' : ''}`} aria-hidden="true">
              <svg viewBox="0 0 16 16" fill="none">
                <path d="M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </button>
        ) : (
          <>
            <div className="cv-head-left">
              <span className="cv-eyebrow">PERSONAL VAULT</span>
            </div>
            <div className="cv-head-actions">
              <button
                type="button"
                className="cv-create-btn"
                disabled={busy}
                onClick={async () => { await mutateVault({ action: 'enable' }, 'Personal vault ready.'); setExpanded(true); }}
              >
                {busy ? 'Creating…' : '+ Create Vault'}
              </button>
            </div>
          </>
        )}
      </div>

      {enabled && vaultCode && expanded ? (
        <div className="cv-body">
          <div className="cv-body-actions">
            {confirmRegen ? (
              <>
                <button
                  type="button"
                  className="cv-btn"
                  disabled={busy}
                  onClick={() => setConfirmRegen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="cv-btn is-danger"
                  disabled={busy}
                  onClick={() => mutateVault({ action: 'regenerate' }, 'New vault link generated (old link revoked).')}
                >
                  Confirm Reset Link
                </button>
              </>
            ) : (
              <button
                type="button"
                className="cv-btn"
                disabled={busy}
                onClick={() => setConfirmRegen(true)}
              >
                Regenerate Link
              </button>
            )}
            <button
              type="button"
              className="cv-btn"
              disabled={busy}
              onClick={async () => {
                await mutateVault({ action: 'disable' }, 'Personal vault disabled.');
                setExpanded(false);
              }}
            >
              {busy ? 'Saving…' : 'Disable'}
            </button>
          </div>
          <div className="dd-grid-2">
            <div className={`dd-card dd-card--shortlink${flash === 'link' ? ' is-flash' : ''}`}>
              <button
                type="button"
                className="dd-card-tap"
                onClick={async () => {
                  if (!fullUrl) return;
                  await copyToClipboard(fullUrl);
                  triggerFlash('link');
                }}
                aria-label="Copy personal vault link"
              >
                <span className="dd-eyebrow">Vault Link</span>
                <strong className="dd-card-strong">{displayUrl}</strong>
                <span className="dd-card-hint">{flash === 'link' ? 'Copied ✓' : 'Tap to Copy'}</span>
              </button>
              <a
                className="dd-icon-button dd-open-button"
                href={vaultPath}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label="Open personal vault in new tab"
                title="Open in New Tab"
              >
                <ExternalIcon />
              </a>
            </div>

            <div className={`dd-card dd-card--shortlink${flash === 'pass' ? ' is-flash' : ''}`}>
              {editingPasscode ? (
                <form
                  className="cv-pass-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = customPasscode.trim();
                    if (clean.length < 4) {
                      setStatusMsg('Passcode must be at least 4 characters.');
                      return;
                    }
                    mutateVault({ action: 'reset_passcode', passcode: clean }, 'Vault passcode updated.');
                  }}
                >
                  <span className="dd-eyebrow">Set Passcode</span>
                  <div className="cv-pass-input-row">
                    <input
                      type="text"
                      className="cv-pass-input"
                      value={customPasscode}
                      onChange={(e) => setCustomPasscode(e.target.value)}
                      placeholder="Min. 4 chars"
                      autoComplete="off"
                      spellCheck="false"
                      disabled={busy}
                      autoFocus
                    />
                    <button type="submit" className="cv-btn is-primary" disabled={busy}>
                      Save
                    </button>
                    <button
                      type="button"
                      className="cv-btn"
                      disabled={busy}
                      onClick={() => {
                        setEditingPasscode(false);
                        setCustomPasscode('');
                      }}
                    >
                      ×
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="dd-card-tap"
                    onClick={async () => {
                      if (!passcode) return;
                      await copyToClipboard(passcode);
                      triggerFlash('pass');
                    }}
                    aria-label="Copy vault passcode"
                  >
                    <span className="dd-eyebrow">Passcode</span>
                    <strong className="dd-card-strong cv-pass-value">
                      {passcode || 'Tap ↻ to set'}
                    </strong>
                    <span className="dd-card-hint">
                      {flash === 'pass' ? 'Copied ✓' : (passcode ? 'Tap to Copy' : 'Legacy hashed passcode')}
                    </span>
                  </button>
                  <div className="cv-card-icons">
                    <button
                      type="button"
                      className="dd-icon-button"
                      disabled={busy}
                      onClick={() => {
                        setCustomPasscode(passcode);
                        setEditingPasscode(true);
                      }}
                      aria-label="Edit vault passcode"
                      title="Set Custom Passcode"
                    >
                      <EditIcon />
                    </button>
                    <button
                      type="button"
                      className="dd-icon-button"
                      disabled={busy}
                      onClick={() => mutateVault({ action: 'reset_passcode' }, 'New passcode generated.')}
                      aria-label="Reset vault passcode"
                      title="Generate New Passcode"
                    >
                      <RefreshIcon />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className={`cv-msg-box${flash === 'msg' ? ' is-flash' : ''}`}>
            <div className="cv-msg-head">
              <span className="dd-eyebrow">Vault Message</span>
              <label className="cv-lastname-toggle">
                <input
                  type="checkbox"
                  checked={useLastName}
                  onChange={(e) => handleToggleLastName(e.target.checked)}
                />
                <span>Use Last Name</span>
              </label>
            </div>
            <pre className="cv-msg-preview">{vaultMessage}</pre>
            <div className="cv-msg-foot">
              <button
                type="button"
                className="cv-btn is-primary"
                onClick={async () => {
                  if (!vaultMessage) return;
                  await copyToClipboard(vaultMessage);
                  triggerFlash('msg');
                }}
              >
                {flash === 'msg' ? 'Message Copied ✓' : 'Copy Message'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {statusMsg ? <p className="cv-status" role="status">{statusMsg}</p> : null}
    </section>
  );
}

function ExternalIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg className="btn-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}
