import React, { useEffect, useState } from 'react';
import { deriveClientPrefixFromTitle } from '../../utils/googleDrive.js';

export function EditDriveModal({
  mode, // 'import' | 'rename'
  session,
  driveLinkedCount = 0,
  onClose,
  onImported,
  onRenamed,
}) {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Import state
  const [rootScope, setRootScope] = useState('FULL RAW'); // 'FULL RAW' | '@starshots.id' | ''
  const [query, setQuery] = useState('');
  const [scopedRoot, setScopedRoot] = useState(null);
  const [folders, setFolders] = useState([]);

  // Rename state
  const [clientPrefix, setClientPrefix] = useState(() => deriveClientPrefixFromTitle(session?.title || ''));
  const [moveRejected, setMoveRejected] = useState(true);
  const [includeRatingSuffix, setIncludeRatingSuffix] = useState(false);
  const [plan, setPlan] = useState(null);
  const [renameResult, setRenameResult] = useState(null);

  const returnTo = session?.id ? `/edit?session=${encodeURIComponent(session.id)}` : '/edit';
  const authUrl = `/api/google-drive-auth?returnTo=${encodeURIComponent(returnTo)}`;

  async function searchFolders(customQuery = '', customRoot = rootScope) {
    setLoading(true);
    setError('');
    try {
      const qVal = String(customQuery || '').trim();
      const qs = new URLSearchParams();
      if (customRoot) qs.set('rootFolder', customRoot);
      if (qVal.includes('drive.google.com')) {
        qs.set('url', qVal);
      } else if (qVal) {
        qs.set('name', qVal);
      }
      const res = await fetch(`/api/google-drive-find-folder?${qs.toString()}`, {
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not search Google Drive folders.');
      }
      setScopedRoot(data.scopedRoot || null);
      setFolders(Array.isArray(data.folders) ? data.folders : []);
    } catch (err) {
      setError(err?.message || 'Could not load Google Drive folders.');
    } finally {
      setLoading(false);
    }
  }

  async function loadRenamePreview(prefixVal, moveRejVal, ratingSuffixVal) {
    if (!session?.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/google-drive-batch-rename', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          clientPrefix: prefixVal,
          moveRejected: moveRejVal,
          includeRatingSuffix: ratingSuffixVal,
          dryRun: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not preview batch rename.');
      }
      setPlan(data);
    } catch (err) {
      setError(err?.message || 'Could not preview batch rename.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch('/api/google-drive-status', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        setStatus(data);
        if (!data?.connected) {
          setLoading(false);
          return;
        }
        if (mode === 'import') {
          const initial = String(session?.title || '').trim();
          setQuery(initial);
          searchFolders(initial, rootScope);
        } else {
          loadRenamePreview(clientPrefix, moveRejected, includeRatingSuffix);
        }
      })
      .catch(() => {
        if (active) {
          setError('Could not check Google Drive status.');
          setLoading(false);
        }
      });
    return () => { active = false; };
  }, [mode, session?.id]);

  async function handleImportFolder(folder) {
    if (!folder?.id || !session?.id || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/cull-import-drive', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          folderId: folder.id,
          folderName: folder.name,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not import photos from Google Drive.');
      }
      onImported?.(data, folder);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Import failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyRename() {
    if (!session?.id || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/google-drive-batch-rename', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          clientPrefix,
          moveRejected,
          includeRatingSuffix,
          dryRun: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Batch rename failed.');
      }
      setRenameResult(data);
      onRenamed?.(data);
    } catch (err) {
      setError(err?.message || 'Batch rename failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="edit-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'import' ? 'Import from Google Drive' : 'Batch Rename in Google Drive'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose?.();
      }}
    >
      <div className="edit-modal-card edit-drive-modal">
        <div className="edit-drive-head">
          <div>
            <h3>{mode === 'import' ? 'Import from Google Drive' : 'Batch Rename in Google Drive'}</h3>
            {mode === 'import' && status?.connected && (
              <p className="edit-drive-sub">
                {!rootScope
                  ? 'Searching all Google Drive folders · Zero R2 storage used'
                  : scopedRoot?.name
                    ? `Scoped inside "${scopedRoot.name}" · Zero R2 storage used`
                    : `Folder "${rootScope}" not found — searching all Drive folders`}
              </p>
            )}
            {mode === 'rename' && (
              <p className="edit-drive-sub">
                In-place rename ordered by EXIF DateTimeOriginal · ★1 → @starshots.id-001
              </p>
            )}
          </div>
          <button type="button" className="edit-btn edit-btn-ghost" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>

        {error && <div className="edit-drive-error">{error}</div>}

        {!status?.connected && !loading ? (
          <div className="edit-drive-empty">
            <p>
              {status?.needsReconnect
                ? 'Google Drive session expired. Reconnect once to continue.'
                : 'Connect your studio Google Drive account once to import photo folders and rename files in-place.'}
            </p>
            <a className="edit-btn edit-btn-primary" href={authUrl}>
              {status?.needsReconnect ? 'Reconnect Google Drive' : 'Connect Google Drive'}
            </a>
          </div>
        ) : mode === 'import' ? (
          <div className="edit-drive-body">
            <div className="edit-drive-scope-row" role="group" aria-label="Google Drive source folder">
              {[
                { value: 'FULL RAW', label: 'FULL RAW' },
                { value: '@starshots.id', label: 'Edited (@starshots.id)' },
                { value: '', label: 'All Drive' },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`edit-drive-scope-btn${rootScope === opt.value ? ' is-active' : ''}`}
                  aria-pressed={rootScope === opt.value}
                  disabled={loading || busy}
                  onClick={() => {
                    setRootScope(opt.value);
                    searchFolders(query, opt.value);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <form
              className="edit-drive-search"
              onSubmit={(e) => {
                e.preventDefault();
                searchFolders(query, rootScope);
              }}
            >
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={rootScope ? `Search folder in ${rootScope} or paste Drive URL…` : 'Search any Drive folder or paste Drive URL…'}
                disabled={loading || busy}
              />
              <button type="submit" className="edit-btn edit-btn-ghost" disabled={loading || busy}>
                Search
              </button>
              {query && (
                <button
                  type="button"
                  className="edit-btn edit-btn-ghost"
                  onClick={() => {
                    setQuery('');
                    searchFolders('', rootScope);
                  }}
                  disabled={loading || busy}
                >
                  All
                </button>
              )}
            </form>

            {busy ? (
              <div className="edit-drive-loading">Importing folder images &amp; EXIF metadata from Google Drive…</div>
            ) : loading ? (
              <div className="edit-drive-loading">Loading folders from Google Drive…</div>
            ) : folders.length === 0 ? (
              <div className="edit-drive-empty">
                <p>No matching folders found{scopedRoot?.name ? ` inside "${scopedRoot.name}"` : ''}. Try clearing search or pasting a Drive folder URL.</p>
              </div>
            ) : (
              <div className="edit-drive-folders">
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    className="edit-drive-folder-row"
                    onClick={() => handleImportFolder(folder)}
                    disabled={busy}
                  >
                    <span>{folder.name}</span>
                    <small>Import →</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="edit-drive-body">
            {driveLinkedCount === 0 ? (
              <div className="edit-drive-empty">
                <p>No Google Drive-linked photos in this session yet. Use &ldquo;☁ Drive&rdquo; to import a folder first.</p>
              </div>
            ) : renameResult ? (
              <div className="edit-drive-result">
                <strong>Done!</strong>
                <p>
                  Renamed <b>{renameResult.renamed}</b> files, moved <b>{renameResult.movedRejected}</b> rejected to <code>_Rejected/</code>
                  {renameResult.unchangedCount ? `, ${renameResult.unchangedCount} already matched` : ''}
                  {renameResult.failed ? `, ${renameResult.failed} failed` : ''}.
                </p>
                <button type="button" className="edit-btn edit-btn-primary" onClick={onClose}>
                  Done
                </button>
              </div>
            ) : (
              <>
                <div className="edit-drive-form">
                  <label className="edit-drive-field">
                    <span>Client Prefix (non-★1 photos)</span>
                    <input
                      type="text"
                      value={clientPrefix}
                      onChange={(e) => setClientPrefix(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <label className="edit-drive-check">
                    <input
                      type="checkbox"
                      checked={moveRejected}
                      onChange={(e) => {
                        setMoveRejected(e.target.checked);
                        loadRenamePreview(clientPrefix, e.target.checked, includeRatingSuffix);
                      }}
                      disabled={busy}
                    />
                    <span>Move [R] Rejected photos to <code>_Rejected/</code> subfolder</span>
                  </label>
                  <label className="edit-drive-check">
                    <input
                      type="checkbox"
                      checked={includeRatingSuffix}
                      onChange={(e) => {
                        setIncludeRatingSuffix(e.target.checked);
                        loadRenamePreview(clientPrefix, moveRejected, e.target.checked);
                      }}
                      disabled={busy}
                    />
                    <span>Append star rating suffix (e.g. <code>{clientPrefix || 'Client'}-001-5.jpg</code>)</span>
                  </label>
                  <button
                    type="button"
                    className="edit-btn edit-btn-ghost"
                    onClick={() => loadRenamePreview(clientPrefix, moveRejected, includeRatingSuffix)}
                    disabled={loading || busy}
                  >
                    Refresh Preview
                  </button>
                </div>

                {loading ? (
                  <div className="edit-drive-loading">Calculating rename plan…</div>
                ) : plan ? (
                  <div className="edit-drive-plan">
                    <div className="edit-drive-stats">
                      <span><b>{plan.renameCount}</b> to rename</span>
                      <span><b>{plan.moveRejectedCount}</b> → _Rejected/</span>
                      <span><b>{plan.unchangedCount}</b> unchanged</span>
                    </div>
                    {Array.isArray(plan.sampleRenames) && plan.sampleRenames.length > 0 && (
                      <div className="edit-drive-samples">
                        {plan.sampleRenames.map((item) => (
                          <div key={item.id} className="edit-drive-sample-row">
                            <span className="is-old">{item.oldName}</span>
                            <span>→</span>
                            <span className="is-new">{item.newName}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="edit-drive-actions">
                      <button
                        type="button"
                        className="edit-btn edit-btn-primary"
                        disabled={busy || (plan.renameCount === 0 && plan.moveRejectedCount === 0)}
                        onClick={handleApplyRename}
                      >
                        {busy
                          ? 'Renaming in Google Drive…'
                          : `Apply to ${plan.renameCount + plan.moveRejectedCount} Files in Drive`}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
