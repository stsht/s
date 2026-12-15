import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildShortUrl, copyToClipboard, resolveDeliveryShortCode } from './deliveryHelpers.js';
import { buildPrintMessage } from '../../../features/deliveries/deliveryMessages.js';
import { readUseLastNamePref } from '../../../utils/salutationPrefs.js';
import { MAX_HERO_HIGHLIGHTS, normalizeHeroHighlights } from '../../../utils/highlights.js';
import {
  analyzePrintPhotoSequence,
  compressImageToWebp,
  formatPrintCopyList,
  formatPrintRegexSearch,
  groupSelectedPrintPhotos,
  sortPrintPhotos,
  stripFileExtension,
} from '../../../utils/printSelection.js';

const COMPACT_FILENAME_PREVIEW_COUNT = 6;

export function DeliveryPrintSection({ deliveryId, delivery = null }) {
  const [photos, setPhotos] = useState([]);
  const [printLimit, setPrintLimit] = useState('');
  const [submittedAt, setSubmittedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [showFileLog, setShowFileLog] = useState(false);
  const [showFullNames, setShowFullNames] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedRegex, setCopiedRegex] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const [highlights, setHighlights] = useState([]);
  const [promotingRole, setPromotingRole] = useState('');
  const [shufflingSneakPeek, setShufflingSneakPeek] = useState(false);
  const [confirmShuffle, setConfirmShuffle] = useState(false);

  useEffect(() => {
    if (!confirmShuffle) return undefined;
    const t = setTimeout(() => setConfirmShuffle(false), 4000);
    return () => clearTimeout(t);
  }, [confirmShuffle]);

  const [lightboxFeedback, setLightboxFeedback] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setConfirmClear(false);
    setShowFullNames(false);
    setLightboxIndex(-1);
    setLightboxFeedback('');
    setStatusNote('');
    fetch(`/api/print-photos?deliveryId=${encodeURIComponent(deliveryId)}`, { credentials: 'same-origin' })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setPhotos(sortPrintPhotos(data.photos || []));
        setPrintLimit(data.printLimit ? String(data.printLimit) : '');
        setSubmittedAt(data.printSubmittedAt || null);
      })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [deliveryId]);

  useEffect(() => {
    if (!deliveryId) {
      setHighlights([]);
      return undefined;
    }
    let active = true;
    fetch(`/api/delivery-highlights?deliveryId=${encodeURIComponent(deliveryId)}`, { credentials: 'same-origin' })
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data?.ok) return;
        setHighlights(Array.isArray(data.highlights) ? data.highlights : []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [deliveryId]);

  const sortedPhotos = useMemo(() => sortPrintPhotos(photos), [photos]);
  const selectedPhotos = useMemo(() => sortedPhotos.filter((p) => p.selected), [sortedPhotos]);

  useEffect(() => {
    setConfirmShuffle(false);
  }, [deliveryId, selectedPhotos.length]);
  const groupedSelected = useMemo(() => groupSelectedPrintPhotos(sortedPhotos), [sortedPhotos]);
  const copyText = useMemo(() => formatPrintCopyList(sortedPhotos), [sortedPhotos]);
  const regexText = useMemo(() => formatPrintRegexSearch(sortedPhotos), [sortedPhotos]);
  const sequenceGroups = useMemo(() => analyzePrintPhotoSequence(sortedPhotos), [sortedPhotos]);
  const totalMissingCount = useMemo(
    () => sequenceGroups.reduce((sum, g) => sum + g.missingCount, 0),
    [sequenceGroups]
  );
  const heroPhotos = useMemo(
    () => normalizeHeroHighlights(highlights),
    [highlights]
  );
  const compactFilenameSummary = useMemo(() => {
    if (!selectedPhotos.length) return '';
    const names = selectedPhotos.map((item) => stripFileExtension(item.filename || '') || item.filename || '');
    if (names.length <= COMPACT_FILENAME_PREVIEW_COUNT) return names.join(', ');
    const hidden = names.length - COMPACT_FILENAME_PREVIEW_COUNT;
    return `${names.slice(0, COMPACT_FILENAME_PREVIEW_COUNT).join(', ')}, … (+${hidden} more)`;
  }, [selectedPhotos]);
  const activeLightboxPhoto = lightboxIndex >= 0 && lightboxIndex < selectedPhotos.length
    ? selectedPhotos[lightboxIndex]
    : null;

  useEffect(() => {
    if (!activeLightboxPhoto) return undefined;
    function handleKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setLightboxIndex(-1);
        setLightboxFeedback('');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setLightboxFeedback('');
        setLightboxIndex((idx) => (idx > 0 ? idx - 1 : idx));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setLightboxFeedback('');
        setLightboxIndex((idx) => (idx < selectedPhotos.length - 1 ? idx + 1 : idx));
      }
    }
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [activeLightboxPhoto, selectedPhotos.length]);

  async function handlePromoteToHero(photo) {
    if (!photo?.id || !deliveryId || promotingRole) return;
    setPromotingRole('hero');
    setLightboxFeedback('');
    try {
      const res = await fetch('/api/delivery-highlight-from-print', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryId,
          printPhotoId: photo.id,
          role: 'peek',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data.highlight) {
        throw new Error(data?.error || 'Could not add photo to Hero Highlights.');
      }
      setHighlights((prev) => [...prev, data.highlight]);
      const nextCount = Math.min(MAX_HERO_HIGHLIGHTS, heroPhotos.length + 1);
      setLightboxFeedback(`Added to Hero (${nextCount}/${MAX_HERO_HIGHLIGHTS}) ✓`);
      window.dispatchEvent(new CustomEvent('ss:highlights-updated', { detail: { deliveryId } }));
    } catch (err) {
      setLightboxFeedback(err?.message || 'Could not add photo to Hero Highlights.');
    } finally {
      setPromotingRole('');
    }
  }

  async function handleShuffleFromPrint() {
    if (!deliveryId || !selectedPhotos.length || shufflingSneakPeek) return;
    if (highlights.length > 0 && !confirmShuffle) {
      setConfirmShuffle(true);
      return;
    }
    setConfirmShuffle(false);
    setShufflingSneakPeek(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/delivery-highlights-shuffle-from-print', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryId,
          count: MAX_HERO_HIGHLIGHTS,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Could not shuffle Hero Highlights.');
      }
      if (Array.isArray(data.highlights)) {
        setHighlights(data.highlights);
      }
      const added = Number(data.addedCount || 0);
      setStatusNote(`Shuffled ${added} selected ${added === 1 ? 'photo' : 'photos'} to Hero Highlights ✓`);
      window.dispatchEvent(new CustomEvent('ss:highlights-updated', { detail: { deliveryId } }));
    } catch (err) {
      setStatusNote(err?.message || 'Could not shuffle Hero Highlights.');
    } finally {
      setShufflingSneakPeek(false);
    }
  }

  async function handleSaveQuota() {
    if (savingSettings) return;
    setSavingSettings(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/print-settings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryId,
          printLimit: printLimit.trim() ? Number(printLimit.trim()) : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save quota.');
      setPrintLimit(data.printLimit ? String(data.printLimit) : '');
      setStatusNote(data.printLimit ? `Quota saved (${data.printLimit} photos).` : 'Quota set to unlimited.');
    } catch (err) {
      setStatusNote(err?.message || 'Could not save quota.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleReopen() {
    if (savingSettings) return;
    setSavingSettings(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/print-settings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId, reopen: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not reopen selection.');
      setSubmittedAt(null);
      setStatusNote('Selection reopened for client edits.');
    } catch (err) {
      setStatusNote(err?.message || 'Could not reopen selection.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleFilesChosen(event) {
    const fileList = Array.from(event.target.files || []).filter((f) => f.type.startsWith('image/'));
    event.target.value = '';
    if (!fileList.length || uploading) return;

    const sortedFiles = [...fileList].sort((a, b) =>
      stripFileExtension(a.name).localeCompare(stripFileExtension(b.name), 'en', { numeric: true, sensitivity: 'base' })
    );

    const existingNames = new Set(
      sortedPhotos.map((p) => String(p.filename || '').trim().toLowerCase())
    );
    const seenInBatch = new Set();
    const queue = [];
    let skippedCount = 0;

    for (const file of sortedFiles) {
      const key = String(file.name || '').trim().toLowerCase();
      if (!key || existingNames.has(key) || seenInBatch.has(key)) {
        skippedCount += 1;
        continue;
      }
      seenInBatch.add(key);
      queue.push(file);
    }

    if (!queue.length) {
      setStatusNote(`All ${skippedCount} selected photo${skippedCount === 1 ? '' : 's'} already uploaded (skipped).`);
      return;
    }

    setUploading(true);
    setStatusNote('');
    const totalToUpload = queue.length;
    const baseOrder = sortedPhotos.length;
    const CONCURRENCY = 5;
    let nextIndex = 0;
    let completedCount = 0;
    let uploadedCount = 0;
    let failedCount = 0;

    const updateProgress = () => {
      const pct = totalToUpload ? Math.round((completedCount / totalToUpload) * 100) : 0;
      const skipPart = skippedCount ? ` · ${skippedCount} skipped` : '';
      setUploadPercent(pct);
      setUploadProgress(`Uploading ${completedCount} / ${totalToUpload} (${pct}%)${skipPart}...`);
    };
    updateProgress();

    async function uploadOne(file, sortOrder) {
      const webpBlob = await compressImageToWebp(file, 1600, 0.82);
      const send = async () => {
        const form = new FormData();
        form.append('deliveryId', String(deliveryId));
        form.append('filename', file.name);
        form.append('sortOrder', String(sortOrder));
        form.append('file', webpBlob, `${stripFileExtension(file.name)}.webp`);

        const res = await fetch('/api/print-photo-upload', {
          method: 'POST',
          credentials: 'same-origin',
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `Failed on ${file.name}`);
        return data;
      };
      try {
        return await send();
      } catch {
        // One automatic retry for brief mobile/Wi-Fi hiccups
        return await send();
      }
    }

    async function worker() {
      while (nextIndex < queue.length) {
        const idx = nextIndex;
        nextIndex += 1;
        const file = queue[idx];
        try {
          const data = await uploadOne(file, baseOrder + idx);
          if (data.skipped) {
            skippedCount += 1;
          } else {
            uploadedCount += 1;
            setPhotos((prev) => {
              if (prev.some((p) => p.id === data.photo.id)) return prev;
              return sortPrintPhotos([...prev, data.photo]);
            });
          }
        } catch {
          failedCount += 1;
        } finally {
          completedCount += 1;
          updateProgress();
        }
      }
    }

    try {
      const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker());
      await Promise.all(workers);
      const parts = [`Uploaded ${uploadedCount} photo${uploadedCount === 1 ? '' : 's'}`];
      if (skippedCount) parts.push(`${skippedCount} duplicate${skippedCount === 1 ? '' : 's'} skipped`);
      if (failedCount) parts.push(`${failedCount} failed (re-select to retry)`);
      setStatusNote(`${parts.join(' · ')}.`);
    } finally {
      setUploading(false);
      setUploadProgress('');
      setUploadPercent(0);
    }
  }

  async function handleClearPhotos() {
    if (savingSettings) return;
    setSavingSettings(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/print-settings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryId, clearPhotos: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not clear photos.');
      setPhotos([]);
      setSubmittedAt(null);
      setConfirmClear(false);
      setStatusNote('Proofing photos cleared from storage.');
    } catch (err) {
      setStatusNote(err?.message || 'Could not clear photos.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCopyList() {
    if (!copyText) return;
    await copyToClipboard(copyText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  async function handleCopyRegex() {
    if (!regexText) return;
    await copyToClipboard(regexText);
    setCopiedRegex(true);
    setTimeout(() => setCopiedRegex(false), 1600);
  }

  async function handleCopyPrintMessage() {
    if (!delivery) return;
    const shortCode = resolveDeliveryShortCode(delivery);
    const link = buildShortUrl(shortCode);
    const text = buildPrintMessage({
      title: delivery.title ?? 'Ms.',
      clientName: delivery.client_name || 'Client',
      link,
      password: String(delivery.password || '').trim(),
      printLimit: printLimit ? Number(printLimit) : null,
      useLastName: readUseLastNamePref(),
    });
    await copyToClipboard(text);
    setCopiedMsg(true);
    setTimeout(() => setCopiedMsg(false), 1600);
  }

  return (
    <div className="dd-print">
      <div className="dd-print-top">
        <div className="dd-print-meta">
          <p className="dd-print-summary">
            {loading
              ? 'Loading...'
              : `${sortedPhotos.length} photo${sortedPhotos.length === 1 ? '' : 's'} · ${selectedPhotos.length}${printLimit ? ` / ${printLimit}` : ''} selected`}
          </p>
          {submittedAt ? <span className="dd-print-badge is-submitted">Submitted</span> : null}
        </div>
        <div className="dd-print-quota">
          <label className="dd-print-quota-label" htmlFor={`print-quota-${deliveryId}`}>Quota</label>
          <input
            id={`print-quota-${deliveryId}`}
            type="number"
            min="1"
            max="5000"
            value={printLimit}
            onChange={(e) => setPrintLimit(e.target.value)}
            placeholder="None"
          />
          <button
            type="button"
            className="dd-print-btn dd-print-btn--ghost"
            onClick={handleSaveQuota}
            disabled={savingSettings}
          >
            Save
          </button>
          {submittedAt ? (
            <button
              type="button"
              className="dd-print-btn dd-print-btn--ghost"
              onClick={handleReopen}
              disabled={savingSettings}
            >
              Reopen
            </button>
          ) : null}
        </div>
      </div>

      {uploadProgress ? (
        <div className="dd-print-progress">
          <div className="dd-print-progress-bar" role="progressbar" aria-valuenow={uploadPercent} aria-valuemin="0" aria-valuemax="100">
            <span style={{ width: `${uploadPercent}%` }} />
          </div>
          <p className="dd-print-note">{uploadProgress}</p>
        </div>
      ) : null}
      {statusNote ? <p className="dd-print-note">{statusNote}</p> : null}

      {sequenceGroups.length ? (
        <div className="dd-print-audit">
          <div className="dd-print-audit-head">
            <span className="dd-eyebrow">
              Upload Check{totalMissingCount ? ` · ${totalMissingCount} Missing` : ' · Sequence OK'}
            </span>
            <button
              type="button"
              className="dd-print-log-toggle"
              onClick={() => setShowFileLog((v) => !v)}
            >
              {showFileLog ? 'Hide Log' : `View Log (${sortedPhotos.length})`}
            </button>
          </div>
          <div className="dd-print-audit-rows">
            {sequenceGroups.map((group) => (
              <div key={group.key} className="dd-print-audit-row">
                <div className="dd-print-audit-label">
                  <strong>{group.prefix}</strong>
                  <span>
                    {group.rangeLabel ? `${group.rangeLabel} · ` : ''}
                    {group.count} file{group.count === 1 ? '' : 's'}
                  </span>
                </div>
                {group.missingCount ? (
                  <span className="dd-print-audit-pill is-missing">
                    Missing: {group.missingRanges.slice(0, 6).map((r) => r.label).join(', ')}
                    {group.missingRanges.length > 6 ? ` +${group.missingRanges.length - 6} more` : ''}
                  </span>
                ) : (
                  <span className="dd-print-audit-pill is-complete">Complete</span>
                )}
              </div>
            ))}
          </div>
          {showFileLog ? (
            <div className="dd-print-log">
              {sequenceGroups.map((group) => (
                <div key={group.key} className="dd-print-log-group">
                  <p className="dd-print-group-title">
                    {group.prefix} <span>({group.count})</span>
                  </p>
                  <ul className="dd-print-log-list">
                    {group.entries.map((entry) => (
                      <li
                        key={entry.id}
                        className={entry.type === 'missing' ? 'is-missing' : entry.selected ? 'is-picked' : ''}
                      >
                        {entry.type === 'missing' ? `Missing · ${entry.label}` : entry.label}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="dd-print-selected">
        <div className="dd-print-selected-head">
          <span className="dd-eyebrow">Selected Photos ({selectedPhotos.length})</span>
          <div className="dd-print-selected-actions">
            <button
              type="button"
              className={`dd-print-btn ${confirmShuffle ? 'dd-print-btn--danger' : 'dd-print-btn--ghost'}`}
              onClick={handleShuffleFromPrint}
              disabled={!selectedPhotos.length || shufflingSneakPeek}
              title={
                !selectedPhotos.length
                  ? 'No selected print photos available to shuffle'
                  : confirmShuffle
                    ? `Tap again to replace ${highlights.length} existing Hero Highlights`
                    : 'Randomly fill up to 6 Hero Highlights from selected prints'
              }
            >
              {shufflingSneakPeek
                ? 'Shuffling…'
                : confirmShuffle
                  ? `Replace ${highlights.length} Hero?`
                  : 'Shuffle 6 Hero'}
            </button>
            <button
              type="button"
              className={`dd-print-btn dd-print-btn--ghost${copied ? ' is-flash' : ''}`}
              onClick={handleCopyList}
              disabled={!selectedPhotos.length}
              title={!selectedPhotos.length ? 'No selected print photos to copy' : 'Copy selected filenames'}
            >
              {copied ? 'Copied' : 'Copy List'}
            </button>
            {submittedAt && regexText ? (
              <button
                type="button"
                className={`dd-print-btn dd-print-btn--confirm${copiedRegex ? ' is-flash' : ''}`}
                onClick={handleCopyRegex}
                title="Copy regex search for Solid Explorer (A|B|C)"
              >
                {copiedRegex ? 'Copied ✓' : 'Copy Search'}
              </button>
            ) : null}
          </div>
        </div>
        {selectedPhotos.length ? (
          <>

          <button
            type="button"
            className={`dd-print-compact-names${showFullNames ? ' is-open' : ''}`}
            onClick={() => setShowFullNames((v) => !v)}
            aria-expanded={showFullNames}
            title={showFullNames ? 'Collapse filename list' : 'Expand full filename list'}
          >
            <span className="dd-print-compact-names-text">{compactFilenameSummary}</span>
            <span className="dd-print-compact-names-toggle">
              {showFullNames ? 'Hide list' : 'List'}
            </span>
          </button>

          {showFullNames ? (
            <div className="dd-print-groups">
              {groupedSelected.map((group) => (
                <div key={group.prefix || 'all'} className="dd-print-group">
                  {groupedSelected.length > 1 ? (
                    <p className="dd-print-group-title">
                      {group.prefix || 'Other'} <span>({group.items.length})</span>
                    </p>
                  ) : null}
                  <ul className="dd-print-list">
                    {group.items.map((item) => (
                      <li key={item.id}>{item.displayName}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : null}

          <div className="dd-print-thumb-scroll">
            <div className="dd-print-thumb-grid" aria-label="Selected print thumbnails">
              {selectedPhotos.map((photo, idx) => {
                const displayName = stripFileExtension(photo.filename || '') || photo.filename || `Photo ${idx + 1}`;
                const src = photo.imageUrl || `/api/print-photo-image?id=${encodeURIComponent(photo.id)}`;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    className="dd-print-thumb"
                    onClick={() => {
                      setLightboxFeedback('');
                      setLightboxIndex(idx);
                    }}
                    title={`Open ${displayName}`}
                  >
                    <img
                      src={src}
                      alt={displayName}
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="dd-print-thumb-label">{displayName}</span>
                  </button>
                );
              })}
            </div>
          </div>
          </>
        ) : null}
      </div>

      {activeLightboxPhoto && typeof document !== 'undefined' ? createPortal(
        <div
          className="dd-print-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Selected photo preview"
          onClick={() => {
            setLightboxIndex(-1);
            setLightboxFeedback('');
          }}
        >
          <div className="dd-print-lightbox-top" onClick={(e) => e.stopPropagation()}>
            <div className="dd-print-lightbox-meta">
              <strong>{stripFileExtension(activeLightboxPhoto.filename || '') || activeLightboxPhoto.filename}</strong>
              <span>{lightboxIndex + 1} / {selectedPhotos.length}</span>
            </div>
            <button
              type="button"
              className="dd-print-lightbox-close"
              onClick={() => {
                setLightboxIndex(-1);
                setLightboxFeedback('');
              }}
              aria-label="Close preview"
            >
              ×
            </button>
          </div>

          <div className="dd-print-lightbox-stage" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="dd-print-lightbox-nav is-prev"
              disabled={lightboxIndex <= 0}
              onClick={() => {
                setLightboxFeedback('');
                setLightboxIndex((idx) => Math.max(0, idx - 1));
              }}
              aria-label="Previous photo"
            >
              ‹
            </button>
            <img
              className="dd-print-lightbox-img"
              src={activeLightboxPhoto.imageUrl || `/api/print-photo-image?id=${encodeURIComponent(activeLightboxPhoto.id)}`}
              alt={stripFileExtension(activeLightboxPhoto.filename || '') || activeLightboxPhoto.filename}
              decoding="async"
            />
            <button
              type="button"
              className="dd-print-lightbox-nav is-next"
              disabled={lightboxIndex >= selectedPhotos.length - 1}
              onClick={() => {
                setLightboxFeedback('');
                setLightboxIndex((idx) => Math.min(selectedPhotos.length - 1, idx + 1));
              }}
              aria-label="Next photo"
            >
              ›
            </button>
          </div>

          <div className="dd-print-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <div className="dd-print-lightbox-actions">
              <button
                type="button"
                className="dd-print-lightbox-btn is-primary"
                disabled={Boolean(promotingRole) || heroPhotos.length >= MAX_HERO_HIGHLIGHTS}
                onClick={() => handlePromoteToHero(activeLightboxPhoto)}
              >
                {promotingRole
                  ? 'Adding to Hero…'
                  : heroPhotos.length >= MAX_HERO_HIGHLIGHTS
                    ? `Hero Full (${MAX_HERO_HIGHLIGHTS}/${MAX_HERO_HIGHLIGHTS})`
                    : `Add to Hero (${heroPhotos.length}/${MAX_HERO_HIGHLIGHTS})`}
              </button>
            </div>
            {lightboxFeedback ? (
              <p className="dd-print-lightbox-feedback" role="status">{lightboxFeedback}</p>
            ) : null}
          </div>
        </div>,
        document.body
      ) : null}

      <div className="dd-print-footer">
        <div className="dd-print-footer-left">
          {sortedPhotos.length ? (
            !confirmClear ? (
              <button
                type="button"
                className="dd-print-btn dd-print-btn--danger"
                onClick={() => setConfirmClear(true)}
                disabled={uploading || savingSettings}
              >
                Clear Photos
              </button>
            ) : (
              <div className="dd-print-confirm">
                <span>Clear {sortedPhotos.length} photos?</span>
                <button
                  type="button"
                  className="dd-print-btn dd-print-btn--danger"
                  onClick={handleClearPhotos}
                  disabled={savingSettings}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="dd-print-btn dd-print-btn--ghost"
                  onClick={() => setConfirmClear(false)}
                  disabled={savingSettings}
                >
                  Cancel
                </button>
              </div>
            )
          ) : null}
        </div>
        <div className="dd-print-footer-right">
          {sortedPhotos.length && delivery ? (
            <button
              type="button"
              className={`dd-print-btn dd-print-btn--ghost${copiedMsg ? ' is-flash' : ''}`}
              onClick={handleCopyPrintMessage}
            >
              {copiedMsg ? 'Copied' : 'Copy Print Message'}
            </button>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={handleFilesChosen}
          />
          <button
            type="button"
            className="dd-print-btn dd-print-btn--primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? 'Uploading...' : 'Upload Photos'}
          </button>
        </div>
      </div>
    </div>
  );
}